"""Unit tests for VinhUniGPT OIDC group-to-role mapping."""

from docsgpt.security.vinhgpt_oidc import resolve_vinhgpt_oidc_role


def test_absent_groups_preserve_existing_assignment():
    assert resolve_vinhgpt_oidc_role(None, admin_groups="admins") is None


def test_unmapped_or_empty_groups_default_to_student():
    assert resolve_vinhgpt_oidc_role([]) == ("student", "oidc_default")
    assert resolve_vinhgpt_oidc_role(["guests"], staff_groups="faculty") == (
        "student",
        "oidc_default",
    )


def test_role_mapping_uses_admin_staff_student_precedence():
    assert resolve_vinhgpt_oidc_role(
        ["students", "faculty", "university-admins"],
        student_groups="students",
        staff_groups="faculty",
        admin_groups="university-admins",
    ) == ("admin", "oidc_group")


def test_staff_and_student_groups_map_independently():
    assert resolve_vinhgpt_oidc_role(
        ["faculty"], staff_groups="faculty"
    ) == ("staff", "oidc_group")
    assert resolve_vinhgpt_oidc_role(
        ["students"], student_groups="students"
    ) == ("student", "oidc_group")


def test_university_admin_group_is_not_a_platform_admin_mapping():
    # This mapper returns only the university role; it has no access to or
    # side effect on DocsGPT's separate user_roles repository.
    assert resolve_vinhgpt_oidc_role(
        ["university-admins"], admin_groups="university-admins"
    ) == ("admin", "oidc_group")
