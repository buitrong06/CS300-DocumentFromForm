"""Target loading, function/spec slicing, and deterministic quote verification."""

from __future__ import annotations

import ast
import copy
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

import yaml

TargetKind = Literal["backend", "frontend"]
TargetGroup = Literal["service", "controller", "data-access", "utility", "frontend"]
CaseCategory = Literal["normal", "boundary", "error"]
CaseSource = Literal["spec", "inferred_from_code"]

_VALID_GROUPS: set[str] = {"service", "controller", "data-access", "utility", "frontend"}
_MIN_QUOTE_LEN = 8
# Longer helpers are shown to the model as a signature only.
_MAX_HELPER_LINES = 30


@dataclass(frozen=True)
class SpecRef:
    path: str
    lines: tuple[int, int] | None = None
    heading: str | None = None


@dataclass(frozen=True)
class ManualMutant:
    id: str
    file: str
    find: str
    replace: str


@dataclass(frozen=True)
class EquivalentMutant:
    id: str
    reason: str


@dataclass(frozen=True)
class Target:
    name: str
    kind: TargetKind
    group: TargetGroup
    files: tuple[str, ...]
    functions: tuple[str, ...]
    specs: tuple[SpecRef, ...]
    sample_test: str
    output_path: str
    has_boundaries: bool
    boundary_reason: str = ""
    manual_mutants: tuple[ManualMutant, ...] = ()
    equivalent_mutants: tuple[EquivalentMutant, ...] = ()


@dataclass
class PlannedCase:
    test_name: str
    category: CaseCategory
    source: CaseSource
    evidence_quote: str
    input_state: str
    expected_behavior: str
    locked: bool = False
    repairs: int = 0
    flipped_fail_to_pass: bool = False
    # A claimed spec quote that is not in the specification, kept only for the report.
    rejected_quote: str = ""


@dataclass(frozen=True)
class TargetContext:
    target: Target
    signatures: str
    full_sources: str
    spec_text: str
    sample_test_code: str
    spec_excerpts: tuple[tuple[str, str], ...] = field(default_factory=tuple)


def _assert_safe_repo_path(repo_root: Path, rel_path: str) -> Path:
    parts = Path(rel_path).parts
    if any(part.lower() == "reports" for part in parts):
        raise ValueError(f"Reading from reports/ is forbidden: {rel_path}")
    resolved = (repo_root / rel_path).resolve()
    root_resolved = repo_root.resolve()
    if root_resolved != resolved and root_resolved not in resolved.parents:
        raise ValueError(f"Path escapes repository root: {rel_path}")
    return resolved


def load_targets(targets_file: Path, repo_root: Path) -> list[Target]:
    raw = yaml.safe_load(targets_file.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or not isinstance(raw.get("targets"), list):
        raise TypeError(f"Invalid targets.yaml format in {targets_file}")

    targets: list[Target] = []
    for entry in raw["targets"]:
        kind = entry["kind"]
        if kind not in ("backend", "frontend"):
            raise ValueError(f"Unsupported target kind: {kind!r}")
        group = entry["group"]
        if group not in _VALID_GROUPS:
            raise ValueError(f"Unsupported target group: {group!r}")
        has_boundaries = bool(entry.get("has_boundaries", True))
        boundary_reason = str(entry.get("boundary_reason", "")).strip()
        if not has_boundaries and not boundary_reason:
            raise ValueError(f"Target {entry['name']!r} has_boundaries=false requires boundary_reason")

        files = tuple(str(p) for p in entry["files"])
        for p in files:
            _assert_safe_repo_path(repo_root, p)
        sample_test = str(entry["sample_test"])
        _assert_safe_repo_path(repo_root, sample_test)
        output_path = str(entry["output_path"])
        _assert_safe_repo_path(repo_root, output_path)

        specs: list[SpecRef] = []
        for s in entry.get("specs", []):
            _assert_safe_repo_path(repo_root, str(s["path"]))
            lines_raw = s.get("lines")
            lines_tuple: tuple[int, int] | None = None
            if lines_raw is not None:
                if not isinstance(lines_raw, list) or len(lines_raw) != 2:
                    raise ValueError(f"Spec lines must be [start, end]: {s}")
                lines_tuple = (int(lines_raw[0]), int(lines_raw[1]))
            heading = str(s["heading"]) if s.get("heading") else None
            if lines_tuple is None and heading is None:
                raise ValueError(f"Spec ref must specify lines or heading: {s}")
            specs.append(SpecRef(path=str(s["path"]), lines=lines_tuple, heading=heading))

        manual_mutants = tuple(
            ManualMutant(
                id=str(m["id"]),
                file=str(m["file"]),
                find=str(m["find"]),
                replace=str(m["replace"]),
            )
            for m in entry.get("manual_mutants", [])
        )
        for m in manual_mutants:
            _assert_safe_repo_path(repo_root, m.file)

        eq_mutants: list[EquivalentMutant] = []
        for eq in entry.get("equivalent_mutants", []):
            reason = str(eq.get("reason", "")).strip()
            if not reason:
                raise ValueError(f"Equivalent mutant {eq.get('id')!r} requires a non-empty reason")
            eq_mutants.append(EquivalentMutant(id=str(eq["id"]), reason=reason))

        targets.append(
            Target(
                name=str(entry["name"]),
                kind=kind,
                group=group,
                files=files,
                functions=tuple(str(fn) for fn in entry["functions"]),
                specs=tuple(specs),
                sample_test=sample_test,
                output_path=output_path,
                has_boundaries=has_boundaries,
                boundary_reason=boundary_reason,
                manual_mutants=manual_mutants,
                equivalent_mutants=tuple(eq_mutants),
            )
        )
    return targets


def extract_spec_excerpt(repo_root: Path, ref: SpecRef) -> str:
    path = _assert_safe_repo_path(repo_root, ref.path)
    if not path.is_file():
        raise ValueError(f"Spec file not found: {ref.path}")
    lines = path.read_text(encoding="utf-8").splitlines()

    if ref.lines is not None:
        start, end = ref.lines
        if start < 1 or end < start or end > len(lines):
            raise ValueError(
                f"Spec line range {start}..{end} out of bounds for {ref.path} ({len(lines)} lines)"
            )
        return "\n".join(lines[start - 1 : end])

    assert ref.heading is not None
    needle = ref.heading.strip()
    target_level = len(needle) - len(needle.lstrip("#"))
    start_idx: int | None = None
    for idx, line in enumerate(lines):
        if line.strip().startswith(needle):
            start_idx = idx
            break
    if start_idx is None:
        raise ValueError(f"Spec heading {needle!r} not found in {ref.path}")

    end_idx = len(lines)
    for idx in range(start_idx + 1, len(lines)):
        stripped = lines[idx].lstrip()
        if stripped.startswith("#"):
            level = len(stripped) - len(stripped.lstrip("#"))
            if level <= target_level and target_level > 0:
                end_idx = idx
                break
    return "\n".join(lines[start_idx:end_idx]).strip()


def extract_py_signatures(source: str, func_names: tuple[str, ...]) -> str:
    tree = ast.parse(source)
    found: dict[str, ast.FunctionDef | ast.AsyncFunctionDef] = {}
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in func_names:
            found[node.name] = node

    missing = [name for name in func_names if name not in found]
    if missing:
        raise ValueError(f"Target Python function(s) not found: {', '.join(missing)}")

    stubs: list[str] = []
    for name in func_names:
        stub_node = copy.deepcopy(found[name])
        stub_node.body = [ast.Expr(value=ast.Constant(value=...))]
        stubs.append(ast.unparse(stub_node))
    return "\n\n".join(stubs)


def extract_py_sources(source: str, func_names: tuple[str, ...]) -> str:
    tree = ast.parse(source)
    lines = source.splitlines()
    imports: list[str] = []
    found: dict[str, ast.FunctionDef | ast.AsyncFunctionDef] = {}
    for node in tree.body:
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            if node.lineno and node.end_lineno:
                imports.append("\n".join(lines[node.lineno - 1 : node.end_lineno]))
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in func_names:
            found[node.name] = node

    missing = [name for name in func_names if name not in found]
    if missing:
        raise ValueError(f"Target Python function(s) not found: {', '.join(missing)}")

    chunks = ["\n".join(imports)] if imports else []
    for name in func_names:
        node = found[name]
        start = node.decorator_list[0].lineno if node.decorator_list else node.lineno
        end = node.end_lineno or node.lineno
        chunks.append("\n".join(lines[start - 1 : end]))
    return "\n\n".join(chunks)


def _defined_names(node: ast.stmt) -> list[str]:
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
        return [node.name]
    targets: list[ast.expr] = []
    if isinstance(node, ast.Assign):
        targets = node.targets
    elif isinstance(node, ast.AnnAssign):
        targets = [node.target]
    return [t.id for t in targets if isinstance(t, ast.Name)]


def _definition_text(source: str, node: ast.stmt) -> str:
    end = node.end_lineno or node.lineno
    if (
        isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        and end - node.lineno > _MAX_HELPER_LINES
    ):
        stub = copy.deepcopy(node)
        stub.body = [ast.Expr(value=ast.Constant(value=...))]
        return ast.unparse(stub)
    decorators = getattr(node, "decorator_list", [])
    start = decorators[0].lineno if decorators else node.lineno
    return "\n".join(source.splitlines()[start - 1 : end])


def extract_py_dependencies(
    repo_root: Path, rel_file: str, source: str, func_names: tuple[str, ...]
) -> list[str]:
    """App definitions that the target functions use directly (helpers, models, constants)."""
    tree = ast.parse(source)
    used = {
        sub.id
        for node in tree.body
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in func_names
        for sub in ast.walk(node)
        if isinstance(sub, ast.Name)
    } - set(func_names)

    wanted: dict[str, set[str]] = {rel_file: set(used)}

    def add_imports(module_tree: ast.Module, names: set[str]) -> None:
        for node in module_tree.body:
            if not (isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("app.")):
                continue
            imported = {a.name for a in node.names if (a.asname or a.name) in names}
            base = f"apps/api/{node.module.replace('.', '/')}"
            package = _assert_safe_repo_path(repo_root, f"{base}/__init__.py")
            if imported and package.is_file():  # a package re-exports names from its modules
                add_imports(ast.parse(package.read_text(encoding="utf-8")), imported)
            elif imported and _assert_safe_repo_path(repo_root, f"{base}.py").is_file():
                wanted.setdefault(f"{base}.py", set()).update(imported)

    add_imports(tree, used)

    blocks: list[str] = []
    for rel, names in wanted.items():
        text = source if rel == rel_file else (repo_root / rel).read_text(encoding="utf-8")
        found = [
            _definition_text(text, node)
            for node in ast.parse(text).body
            if names.intersection(_defined_names(node))
        ]
        if found:
            blocks.append(f"# {rel} (used by the target)\n" + "\n\n".join(found))
    return blocks


def _extract_ts_signature_block(text: str, name: str) -> str | None:
    pattern = re.compile(
        rf"(?:export\s+)?(?:async\s+)?function\s+{re.escape(name)}\s*\([^)]*\)(?:\s*:\s*[^{{]+)?\s*\{{",
        re.MULTILINE,
    )
    match = pattern.search(text)
    if not match:
        return None
    header = match.group(0).rstrip("{").rstrip()
    return f"{header} {{ /* body omitted */ }}"


def _extract_ts_interfaces(text: str) -> list[str]:
    blocks: list[str] = []
    for match in re.finditer(r"export\s+(?:interface|type)\s+\w+[^{=]*\{", text):
        start = match.start()
        depth = 0
        pos = match.end() - 1
        while pos < len(text):
            ch = text[pos]
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    blocks.append(text[start : pos + 1])
                    break
            pos += 1
    return blocks


def extract_ts_signatures(sources_by_file: dict[str, str], func_names: tuple[str, ...]) -> str:
    combined = "\n".join(sources_by_file.values())
    found: list[str] = []
    missing: list[str] = []
    for name in func_names:
        sig = _extract_ts_signature_block(combined, name)
        if sig is None:
            missing.append(name)
        else:
            found.append(sig)
    if missing:
        raise ValueError(f"Target TypeScript function(s) not found: {', '.join(missing)}")

    interfaces: list[str] = []
    for text in sources_by_file.values():
        interfaces.extend(_extract_ts_interfaces(text))
    return "\n\n".join(interfaces + found)


def _sibling_module_sources(repo_root: Path, sources_by_file: dict[str, str]) -> list[str]:
    """Sources of the `./module` files that the target imports and a test usually mocks."""
    found: dict[str, str] = {}
    for rel, content in sources_by_file.items():
        for name in re.findall(r"""from\s+['"]\./([\w.-]+)['"]""", content):
            for suffix in (".ts", ".tsx"):
                sibling = (Path(rel).parent / f"{name}{suffix}").as_posix()
                path = _assert_safe_repo_path(repo_root, sibling)
                if name.endswith(".mock") or sibling in sources_by_file or not path.is_file():
                    continue
                found[sibling] = path.read_text(encoding="utf-8")
    return [f"// {rel} (imported by the target)\n{content}" for rel, content in found.items()]


def build_target_context(
    repo_root: Path,
    target: Target,
    *,
    include_specs: bool = True,
) -> TargetContext:
    sources_by_file: dict[str, str] = {}
    for rel in target.files:
        path = _assert_safe_repo_path(repo_root, rel)
        if not path.is_file():
            raise ValueError(f"Target source file not found: {rel}")
        sources_by_file[rel] = path.read_text(encoding="utf-8")

    sample_path = _assert_safe_repo_path(repo_root, target.sample_test)
    if not sample_path.is_file():
        raise ValueError(f"Sample test file not found: {target.sample_test}")
    sample_test_code = sample_path.read_text(encoding="utf-8")

    if target.kind == "backend":
        sig_parts: list[str] = []
        src_parts: list[str] = []
        dependencies: list[str] = []
        remaining = list(target.functions)
        for rel, content in sources_by_file.items():
            tree = ast.parse(content)
            in_file = tuple(
                fn
                for fn in remaining
                if any(
                    isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == fn
                    for n in tree.body
                )
            )
            if in_file:
                sig_parts.append(f"# {rel}\n{extract_py_signatures(content, in_file)}")
                src_parts.append(f"# {rel}\n{extract_py_sources(content, in_file)}")
                dependencies.extend(extract_py_dependencies(repo_root, rel, content, in_file))
                remaining = [fn for fn in remaining if fn not in in_file]
        if remaining:
            raise ValueError(f"Target Python function(s) not found: {', '.join(remaining)}")
        signatures = "\n\n".join(sig_parts)
        full_sources = "\n\n".join(src_parts + dependencies)
    else:
        signatures = extract_ts_signatures(sources_by_file, target.functions)
        full_sources = "\n\n".join(
            [f"// {rel}\n{content}" for rel, content in sources_by_file.items()]
            + _sibling_module_sources(repo_root, sources_by_file)
        )

    excerpts: list[tuple[str, str]] = []
    if include_specs:
        for ref in target.specs:
            label = (
                f"{ref.path}:{ref.lines[0]}-{ref.lines[1]}"
                if ref.lines
                else f"{ref.path} ({ref.heading})"
            )
            excerpts.append((label, extract_spec_excerpt(repo_root, ref)))
    spec_text = "\n\n".join(f"[{label}]\n{text}" for label, text in excerpts)

    return TargetContext(
        target=target,
        signatures=signatures,
        full_sources=full_sources,
        spec_text=spec_text,
        sample_test_code=sample_test_code,
        spec_excerpts=tuple(excerpts),
    )


def _normalize_quote(text: str) -> str:
    """Ignore whitespace and Markdown code/bold marks, which the model drops; words must still match."""
    return " ".join(text.replace("`", "").replace("**", "").split())


def verify_evidence_quote(quote: str, spec_text: str) -> bool:
    norm_quote = _normalize_quote(quote)
    if len(norm_quote) < _MIN_QUOTE_LEN or not spec_text.strip():
        return False
    return norm_quote in _normalize_quote(spec_text)


def verify_and_lock_cases(cases: list[PlannedCase], spec_text: str) -> list[PlannedCase]:
    verified: list[PlannedCase] = []
    for case in cases:
        if case.source == "spec" and verify_evidence_quote(case.evidence_quote, spec_text):
            verified.append(
                PlannedCase(
                    test_name=case.test_name,
                    category=case.category,
                    source="spec",
                    evidence_quote=case.evidence_quote,
                    input_state=case.input_state,
                    expected_behavior=case.expected_behavior,
                    locked=True,
                )
            )
        else:
            verified.append(
                PlannedCase(
                    test_name=case.test_name,
                    category=case.category,
                    source="inferred_from_code",
                    evidence_quote="",
                    input_state=case.input_state,
                    expected_behavior=case.expected_behavior,
                    locked=False,
                    rejected_quote=case.evidence_quote if case.source == "spec" else "",
                )
            )
    return verified
