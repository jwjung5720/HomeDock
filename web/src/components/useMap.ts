import { useEffect, useState } from "react";
import type { MapData } from "../../shared/types.ts";
import { mapApi } from "../api.ts";

/** The 3D map's data, loaded once per mount; `retry` loads it again after a failure. */
export function useMap() {
  const [map, setMap] = useState<MapData | null>(null);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    mapApi().then(
      (data) => { if (active) setMap(data); },
      () => { if (active) setError(true); },
    );
    return () => { active = false; };
  }, [reload]);
  return { map, error, retry: () => { setError(false); setReload((n) => n + 1); } };
}
