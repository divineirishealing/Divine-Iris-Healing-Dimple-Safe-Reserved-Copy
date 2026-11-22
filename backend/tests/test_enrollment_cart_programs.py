from utils.enrollment_cart_programs import collect_program_titles_from_enrollment, format_program_titles


def test_portal_cart_lines_and_participants():
    e = {
        "item_title": "Heal The Heart",
        "item_id": "p-heart",
        "portal_cart_lines": [{"program_id": "p-heart"}, {"program_id": "p-detox"}],
        "participants": [
            {"program_title": "Heal The Heart"},
            {"program_title": "Stress Detox"},
        ],
    }
    prog = {
        "p-heart": {"title": "Heal The Heart"},
        "p-detox": {"title": "The Stress Detox"},
    }
    titles = collect_program_titles_from_enrollment(e, programs_by_id=prog)
    assert "Heal The Heart" in titles
    assert "The Stress Detox" in titles
    assert format_program_titles(titles) == "Heal The Heart · The Stress Detox"