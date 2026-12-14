import { initialOf } from "./initialOf";

/** Round avatar showing the Vietnamese-friendly name initial used across rows. */
export function MemberAvatar({ name, small = false }: { name: string; small?: boolean }) {
  return (
    <div
      className={`fapp-avatar fapp-avatar-circle${small ? " fapp-avatar-sm" : ""}`}
      aria-hidden="true"
    >
      {initialOf(name)}
    </div>
  );
}
