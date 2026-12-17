from app.modules.templates.services.docx_analyzer import DocxAnalyzer
from app.modules.templates.services.docx_preview import DocxPreviewRenderer
from tests.templates.test_docx_analyzer import docx_with_body


def test_preview_keeps_word_alignment_and_renders_detected_regions_as_fields() -> None:
    source = docx_with_body(
        '<w:p><w:pPr><w:jc w:val="center"/></w:pPr>'
        "<w:r><w:rPr><w:b/></w:rPr><w:t>THÔNG BÁO</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>Họ tên: {{Họ tên}}</w:t></w:r></w:p>"
    )
    generation = DocxAnalyzer().analyze(source, "mau.docx")
    html = DocxPreviewRenderer().render(source, generation)
    assert "text-align:center" in html
    assert "<strong>THÔNG BÁO</strong>" in html
    assert 'class="docx-form-field"' in html
    assert 'aria-label="Họ tên"' in html


def test_preview_renders_every_binding_of_a_field_in_the_same_paragraph() -> None:
    source = docx_with_body(
        "<w:p><w:r><w:t>Người ký: {{Họ tên}}; Người nộp: {{Họ </w:t></w:r>"
        "<w:r><w:t>tên}}</w:t></w:r></w:p>"
    )
    generation = DocxAnalyzer().analyze(source, "repeated-field.docx")
    [field] = generation.candidates
    assert len(field.occurrences) == 2

    html = DocxPreviewRenderer().render(source, generation)

    assert html.count(f'data-field-id="{field.id}"') == 2
    assert "{{" not in html
    assert "}}" not in html


def test_preview_ignores_a_malicious_word_color_attribute() -> None:
    source = docx_with_body(
        '<w:p><w:r><w:rPr><w:color w:val="000000&quot; onmouseover=&quot;alert(1)"/>'
        "</w:rPr><w:t>Nội dung an toàn</w:t></w:r></w:p>"
    )
    generation = DocxAnalyzer().analyze(source, "malicious-color.docx")

    html = DocxPreviewRenderer().render(source, generation)

    assert "onmouseover" not in html
    assert "alert(1)" not in html


def test_consecutive_unlabeled_dotted_lines_render_as_one_large_field() -> None:
    source = docx_with_body(
        "<w:p><w:r><w:t>Nội dung trình bày:</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>………………………………</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>………………………………</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>………………………………</w:t></w:r></w:p>"
    )
    generation = DocxAnalyzer().analyze(source, "mau.docx")
    html = DocxPreviewRenderer().render(source, generation)
    assert html.count("<textarea") == 1
    assert "height:114px" in html
    assert f'data-field-id="{generation.candidates[0].id}"' in html
    assert "docx-form-field-number-cells" not in html
    assert "……………………" not in html


def test_cccd_vml_entry_cells_become_one_fillable_digit_field() -> None:
    from pathlib import Path

    sample = Path(__file__).parents[3] / "web/public/samples/1604372463_Mau_CC01.docx"
    source = sample.read_bytes()
    generation = DocxAnalyzer().analyze(source, sample.name)
    field = next(
        candidate
        for candidate in generation.candidates
        if candidate.label.startswith("5. Số CMND/CCCD")
    )
    assert field.type.value == "number"
    assert field.occurrences[0].start == field.occurrences[0].end

    html = DocxPreviewRenderer().render(source, generation)
    assert 'class="docx-form-field docx-form-field-number-cells"' in html
    assert 'inputmode="numeric" maxlength="12"' in html
    assert (
        'style="position:absolute;z-index:3;left:171pt;top:-0.2pt;width:288pt;height:17.25pt;--slot-width:24pt"'
        in html
    )


def test_ct01_finds_id_grids_member_rows_and_signatory_areas() -> None:
    from pathlib import Path

    sample = Path(__file__).parents[3] / "web/public/samples/1698204115_CT01.docx"
    source = sample.read_bytes()
    generation = DocxAnalyzer().analyze(source, sample.name)
    assert (
        len([field for field in generation.candidates if field.label.startswith("Thành viên ")])
        == 42
    )
    assert (
        next(field for field in generation.candidates if field.label == "3. Giới tính").type.value
        == "choice"
    )
    identity_fields = [
        field
        for field in generation.candidates
        if field.label.startswith(("4. Số định danh", "13. Số định danh"))
    ]
    assert len(identity_fields) == 2
    assert all(field.rules.max_length == 12 for field in identity_fields)
    assert (
        len(
            [
                field
                for field in generation.candidates
                if "ý kiến" in field.label.casefold() or "chữ ký" in field.label.casefold()
            ]
        )
        == 4
    )
    assert any(
        field.label.startswith("5. Số điện thoại")
        and field.occurrences[0].end > field.occurrences[0].start + 1
        for field in generation.candidates
    )

    html = DocxPreviewRenderer().render(source, generation)
    assert html.count('class="docx-number-grid-group"') == 2
    assert html.count("<textarea") == 4
    assert "…………" not in html


def test_identifier_application_resolves_reference_blanks_and_wingdings_checkboxes() -> None:
    from pathlib import Path

    sample = (
        Path(__file__).parents[3]
        / "web/public/samples/Ban_khai_dang_ky_ten_dinh_danh_1740715404.docx"
    )
    source = sample.read_bytes()
    generation = DocxAnalyzer().analyze(source, sample.name)
    action = next(field for field in generation.candidates if field.label == "Hình thức đề nghị")
    applicant = next(
        field
        for field in generation.candidates
        if field.label == "Tên cá nhân, tổ chức/doanh nghiệp"
    )
    assert action.type.value == "choice"
    assert [option.label for option in action.options] == ["Cấp", "Cấp lại", "Gia hạn"]
    assert len(action.occurrences) == 4
    assert len(applicant.occurrences) == 3

    name_boxes = next(
        field for field in generation.candidates if field.label == "1. Tên định danh đăng ký"
    )
    assert name_boxes.methods[0].value == "boxed_field"
    assert name_boxes.rules.max_length == 11
    network_options = [
        field
        for field in generation.candidates
        if "Dự kiến sử dụng tên định danh trên các mạng —" in field.label
    ]
    assert len(network_options) == 6
    assert {field.label.rsplit("— ", 1)[-1] for field in network_options} == {
        "Viettel",
        "MobiFone",
        "Vinaphone",
        "Vietnamobile",
        "Gtel",
        "Mạng khác",
    }

    html = DocxPreviewRenderer().render(source, generation)
    assert html.count('type="checkbox"') == 6
    assert 'class="docx-form-field docx-form-field-character-cells"' in html
    assert "BẢN KHAI …" not in html
    assert "…… (2) đề nghị" not in html


def test_preview_handles_decimal_ooxml_table_and_layout_dimensions() -> None:
    source = docx_with_body(
        "<w:tbl>"
        '<w:tblPr><w:tblW w:w="9000.5" w:type="dxa"/></w:tblPr>'
        '<w:tblGrid><w:gridCol w:w="5409.000000000001"/><w:gridCol w:w="3591.5"/></w:tblGrid>'
        "<w:tr><w:tc>"
        '<w:p><w:pPr><w:spacing w:before="120.5" w:after="60.2"/>'
        '<w:ind w:left="180.4" w:firstLine="90.1"/></w:pPr>'
        '<w:r><w:rPr><w:sz w:val="24.0"/></w:rPr><w:t>Họ tên: {{Họ tên}}</w:t></w:r></w:p>'
        "</w:tc><w:tc><w:p><w:r><w:t>Ghi chú</w:t></w:r></w:p></w:tc></w:tr>"
        "</w:tbl>"
        '<w:sectPr><w:pgSz w:w="11906.2" w:h="16838.4"/>'
        '<w:pgMar w:top="1134.5" w:right="1134.5" w:bottom="1134.5" w:left="1701.5"/></w:sectPr>'
    )
    generation = DocxAnalyzer().analyze(source, "decimal-dimensions.docx")

    html = DocxPreviewRenderer().render(source, generation)

    assert '<table class="docx-preview-table"' in html
    assert 'aria-label="Họ tên"' in html
    assert "font-size:12pt" in html


def test_preview_renders_zero_width_manual_binding_at_run_boundary() -> None:
    from app.modules.templates.schemas import (
        CandidateStatus,
        DetectionMethod,
        FieldCandidate,
        FieldType,
        SourceLocation,
    )

    source = docx_with_body(
        '<w:p><w:r><w:t>- Thời gian triển khai:</w:t></w:r>'
        '<w:r><w:t xml:space="preserve"> </w:t></w:r></w:p>'
    )
    generation = DocxAnalyzer().analyze(source, "manual-insert.docx")
    block = generation.blocks[0]
    boundary = len("- Thời gian triển khai:")
    manual = FieldCandidate(
        id="manual-time-1",
        label="Thời gian triển khai",
        type=FieldType.SHORT_TEXT,
        status=CandidateStatus.ACCEPTED,
        occurrences=[
            SourceLocation(
                block_id=block.id,
                start=boundary,
                end=boundary,
                path=block.path,
                excerpt=block.text,
            )
        ],
        methods=[DetectionMethod.MANUAL],
        confidence=1.0,
    )
    generation.candidates.append(manual)

    html = DocxPreviewRenderer().render(source, generation)

    assert 'data-field-id="manual-time-1"' in html
    assert 'aria-label="Thời gian triển khai"' in html


def test_preview_drops_grid_on_a_borderless_table_and_spans_a_whole_line_field() -> None:
    source = docx_with_body(
        "<w:tbl><w:tblPr><w:tblBorders>"
        '<w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/>'
        '<w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/>'
        "</w:tblBorders></w:tblPr><w:tr><w:tc>"
        '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>{{ho_ten}}</w:t></w:r></w:p>'
        "</w:tc></w:tr></w:tbl>"
        "<w:tbl><w:tblPr><w:tblBorders>"
        '<w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/>'
        '<w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/>'
        '<w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/>'
        "</w:tblBorders></w:tblPr><w:tr><w:tc>"
        "<w:p><w:r><w:t>Ô có lưới</w:t></w:r></w:p>"
        "</w:tc></w:tr></w:tbl>"
    )
    html = DocxPreviewRenderer().render(source, DocxAnalyzer().analyze(source, "frame.docx"))

    assert html.count("docx-preview-table-plain") == 1
    assert 'class="docx-form-field docx-form-field-line"' in html
    assert 'style="width:78px"' not in html


def test_preview_sizes_an_inline_field_to_the_rule_beneath_it() -> None:
    source = docx_with_body(
        '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
        '<w:pgMar w:top="1134" w:right="850" w:bottom="1134" w:left="1701"/></w:sectPr>'
        '<w:p><w:pPr><w:jc w:val="center"/></w:pPr>'
        "<w:r><w:t>Về việc {{trich_yeu}}</w:t></w:r></w:p>"
        "<w:p><w:pPr>"
        '<w:ind w:left="3000" w:right="3000"/>'
        '<w:pBdr><w:bottom w:val="single" w:sz="8" w:space="1" w:color="auto"/></w:pBdr>'
        "</w:pPr></w:p>"
    )
    html = DocxPreviewRenderer().render(source, DocxAnalyzer().analyze(source, "subject.docx"))

    # Page margins become padding outside the content box, so they do not shrink the rule.
    width = (11906 - 3000 - 3000) / 15
    assert f'class="docx-preview-rule-line" style="width:{width:.2f}px"' in html
    assert "docx-form-field-on-rule" in html
