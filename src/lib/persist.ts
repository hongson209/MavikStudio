import type { Provider, Settings, TextStyle } from "@/store/useAppStore";

const STORAGE_KEY = "mavik.prefs.v1";

export type PersistedPrefs = {
  providers: Provider[];
  activeProviderId: string | null;
  freeEngine: string | null;
  settings: Settings;
  textStyle: TextStyle;
};

export function loadPersisted(defaultSettings: Settings, defaultText: TextStyle): PersistedPrefs {
  const fallback: PersistedPrefs = {
    providers: [],
    activeProviderId: null,
    freeEngine: "google",
    settings: defaultSettings,
    textStyle: defaultText,
  };
  if (typeof window === "undefined") return fallback;
  try {
    const rawText = window.localStorage.getItem(STORAGE_KEY);
    if (!rawText) return fallback;
    const raw = JSON.parse(rawText) as Partial<PersistedPrefs>;
    const providers = Array.isArray(raw.providers)
      ? raw.providers
          .filter((p): p is Provider => Boolean(p && typeof p === "object" && typeof p.id === "string"))
          .map((p) => ({
            ...p,
            models: Array.isArray(p.models) ? p.models : [],
            state: p.state === "fetching" ? "idle" : (p.state ?? "idle"),
          }))
      : [];
    const activeProviderId =
      typeof raw.activeProviderId === "string" && providers.some((p) => p.id === raw.activeProviderId)
        ? raw.activeProviderId
        : (providers[0]?.id ?? null);
    const freeEngine =
      raw.freeEngine === "bing"
        ? "google"
        : typeof raw.freeEngine === "string" || raw.freeEngine === null
          ? raw.freeEngine
          : "google";
    const settings: Settings = {
      ...defaultSettings,
      ...(raw.settings && typeof raw.settings === "object" ? raw.settings : {}),
    };
    const textStyle: TextStyle = {
      ...defaultText,
      ...(raw.textStyle && typeof raw.textStyle === "object" ? raw.textStyle : {}),
    };
    return { providers, activeProviderId, freeEngine, settings, textStyle };
  } catch {
    return fallback;
  }
}

export function savePersisted(data: PersistedPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          ...data,
          textStyle: { ...data.textStyle, materialImage: null },
        }),
      );
    } catch {
      /* bỏ qua nếu trình duyệt/WebView từ chối ghi localStorage */
    }
  }
}
