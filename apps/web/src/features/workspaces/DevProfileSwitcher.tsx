import { useEffect, useState } from "react";

import { getCurrentProfile, listDevProfiles, selectDevProfile } from "./api";

export function DevProfileSwitcher() {
  const [options, setOptions] = useState<Awaited<ReturnType<typeof listDevProfiles>>>({});
  const [current, setCurrent] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([listDevProfiles(), getCurrentProfile()]).then(([profiles, profile]) => {
      if (!active) return;
      setOptions(profiles);
      setCurrent(Object.keys(profiles).find((key) => profiles[key]?.id === profile.id) ?? "");
    }).catch(() => {
      // The switcher remains hidden when development sign-in is unavailable.
    });
    return () => { active = false; };
  }, []);

  async function changeProfile(key: string) {
    setPending(true);
    setError("");
    try {
      await selectDevProfile(key);
      window.location.replace("/app/workspace");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thể đổi tài khoản thử nghiệm.");
      setPending(false);
    }
  }

  if (!current) return null;

  return (
    <div className="workspace-profile">
      <label>
        Tài khoản thử nghiệm
        <select value={current} disabled={pending} onChange={(event) => void changeProfile(event.target.value)}>
          {Object.entries(options).map(([key, profile]) => (
            <option key={key} value={key}>{profile.display_name} · {profile.email}</option>
          ))}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
