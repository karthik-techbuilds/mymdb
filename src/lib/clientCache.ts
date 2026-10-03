// The last data each screen loaded, kept while the app is open. Switching tabs
// shows it at once and refreshes in the background, instead of a spinner on
// every tap. Memory only: gone on reload, and cleared on sign-out so the next
// person never sees it.
const store = new Map<string, unknown>();

export const cacheGet = <T>(key: string) => store.get(key) as T | undefined;
export const cacheSet = (key: string, value: unknown) => void store.set(key, value);
export const cacheClear = () => store.clear();
