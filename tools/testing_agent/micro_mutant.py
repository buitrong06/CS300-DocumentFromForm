"""AST micro-mutants (backend) and manual mutants (frontend) run in temp copies."""

from __future__ import annotations

import ast
import copy
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from tools.testing_agent.context import Target

_CMP_SWAP: dict[type[ast.cmpop], type[ast.cmpop]] = {
    ast.Lt: ast.LtE,
    ast.LtE: ast.Lt,
    ast.Gt: ast.GtE,
    ast.GtE: ast.Gt,
    ast.Eq: ast.NotEq,
    ast.NotEq: ast.Eq,
    ast.Is: ast.IsNot,
    ast.IsNot: ast.Is,
    ast.In: ast.NotIn,
    ast.NotIn: ast.In,
}
_BOOL_SWAP: dict[type[ast.boolop], type[ast.boolop]] = {
    ast.And: ast.Or,
    ast.Or: ast.And,
}


@dataclass(frozen=True)
class Mutant:
    id: str
    file: str
    description: str
    mutated_source: str


@dataclass(frozen=True)
class MutantOutcome:
    mutant: Mutant
    killed: bool
    reason: str


@dataclass(frozen=True)
class MutationReport:
    total: int
    killed: int
    survived: tuple[MutantOutcome, ...]
    skipped_equivalent: tuple[str, ...]
    outcomes: tuple[MutantOutcome, ...]

    @property
    def all_killed(self) -> bool:
        return self.total > 0 and len(self.survived) == 0


def generate_py_mutants(
    source: str,
    rel_file: str,
    func_names: tuple[str, ...],
    equivalent_ids: set[str] | None = None,
) -> tuple[list[Mutant], list[str]]:
    """Generate single-operator AST mutants strictly inside the named functions."""
    eq_ids = equivalent_ids or set()
    tree = ast.parse(source)
    mutants: list[Mutant] = []
    skipped: list[str] = []

    target_funcs = [
        node
        for node in tree.body
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in func_names
    ]
    for func_node in target_funcs:
        # Collect mutation sites in deterministic AST walk order inside this function.
        sites: list[tuple[str, int, int, str, str]] = []
        for idx, sub in enumerate(ast.walk(func_node)):
            if isinstance(sub, ast.Compare):
                for op_i, op in enumerate(sub.ops):
                    op_cls = type(op)
                    if op_cls in _CMP_SWAP:
                        rel_line = getattr(sub, "lineno", func_node.lineno) - func_node.lineno
                        sites.append(("cmp", idx, op_i, op_cls.__name__, _CMP_SWAP[op_cls].__name__))
            elif isinstance(sub, ast.BoolOp):
                bool_cls = type(sub.op)
                if bool_cls in _BOOL_SWAP:
                    rel_line = getattr(sub, "lineno", func_node.lineno) - func_node.lineno
                    sites.append(("bool", idx, 0, bool_cls.__name__, _BOOL_SWAP[bool_cls].__name__))

        for site_num, (kind, walk_idx, op_i, old_name, new_name) in enumerate(sites):
            mutated_tree = copy.deepcopy(tree)
            mut_func = next(
                n
                for n in mutated_tree.body
                if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
                and n.name == func_node.name
            )
            mut_node = list(ast.walk(mut_func))[walk_idx]
            rel_line = getattr(mut_node, "lineno", mut_func.lineno) - mut_func.lineno
            mutant_id = f"{func_node.name}:L+{rel_line}:{old_name}_to_{new_name}:{site_num}"
            if mutant_id in eq_ids:
                skipped.append(mutant_id)
                continue

            original_code = ast.unparse(mut_node)
            if kind == "cmp":
                assert isinstance(mut_node, ast.Compare)
                mut_node.ops[op_i] = _CMP_SWAP[type(mut_node.ops[op_i])]()
            else:
                assert isinstance(mut_node, ast.BoolOp)
                mut_node.op = _BOOL_SWAP[type(mut_node.op)]()

            ast.fix_missing_locations(mutated_tree)
            mutants.append(
                Mutant(
                    id=mutant_id,
                    file=rel_file,
                    description=(
                        f"{func_node.name} (+{rel_line}L): `{original_code}`"
                        f" changed to `{ast.unparse(mut_node)}`"
                    ),
                    mutated_source=ast.unparse(mutated_tree) + "\n",
                )
            )
    return mutants, skipped


def generate_frontend_mutants(temp_root: Path, target: Target) -> list[Mutant]:
    mutants: list[Mutant] = []
    for entry in target.manual_mutants:
        file_path = temp_root / entry.file
        raw = file_path.read_text(encoding="utf-8")
        normalized = raw.replace("\r\n", "\n")
        needle = entry.find.replace("\r\n", "\n").rstrip("\n")
        replacement = entry.replace.replace("\r\n", "\n").rstrip("\n")
        if needle not in normalized:
            raise ValueError(
                f"Manual mutant {entry.id!r}: pattern not found in {entry.file}: {needle!r}"
            )
        mutated = normalized.replace(needle, replacement, 1)
        mutants.append(
            Mutant(
                id=entry.id,
                file=entry.file,
                description=(
                    f"{entry.file}: `{' '.join(needle.split())}`"
                    f" changed to `{' '.join(replacement.split())}`"
                ),
                mutated_source=mutated,
            )
        )
    return mutants


# Callback signature: (temp_root) -> (killed_by_assertion: bool, reason: str)
MutantExecutor = Callable[[Path], tuple[bool, str]]


def run_mutation_gate(
    target: Target,
    temp_root: Path,
    execute_tests: MutantExecutor,
) -> MutationReport:
    """Apply each mutant inside temp_root only, run tests, and always restore."""
    eq_ids = {m.id for m in target.equivalent_mutants}
    mutants: list[Mutant] = []
    skipped: list[str] = []

    if target.kind == "backend":
        for rel_file in target.files:
            source = (temp_root / rel_file).read_text(encoding="utf-8")
            file_mutants, file_skipped = generate_py_mutants(
                source, rel_file, target.functions, eq_ids
            )
            mutants.extend(file_mutants)
            skipped.extend(file_skipped)
    else:
        mutants = generate_frontend_mutants(temp_root, target)

    outcomes: list[MutantOutcome] = []
    for mutant in mutants:
        file_path = temp_root / mutant.file
        original_bytes = file_path.read_bytes()
        try:
            file_path.write_text(mutant.mutated_source, encoding="utf-8")
            killed, reason = execute_tests(temp_root)
        finally:
            file_path.write_bytes(original_bytes)
        outcomes.append(MutantOutcome(mutant=mutant, killed=killed, reason=reason))

    survived = tuple(o for o in outcomes if not o.killed)
    killed_count = sum(1 for o in outcomes if o.killed)
    return MutationReport(
        total=len(outcomes),
        killed=killed_count,
        survived=survived,
        skipped_equivalent=tuple(skipped),
        outcomes=tuple(outcomes),
    )
