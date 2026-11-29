from app.core.config import Settings
from app.modules.auth.schemas import CurrentUser

DEV_PROFILE_COOKIE = "docfill_dev_profile"


def dev_profiles(settings: Settings) -> dict[str, CurrentUser]:
    return {
        key: CurrentUser(id=uid, email=email, display_name=name, auth_mode="dev_bypass")
        for key, uid, email, name in (
            ("default", "dev-user-001", settings.auth_dev_user_email, "Dev User"),
            (
                "recipient-a",
                "dev-workspace-recipient-a",
                "recipient-a@example.test",
                "Người nhận A",
            ),
            (
                "recipient-b",
                "dev-workspace-recipient-b",
                "recipient-b@example.test",
                "Người nhận B",
            ),
        )
    }
