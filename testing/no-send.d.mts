/**
 * The env files Next's loader can read in an app's folder, in any mode. More
 * than `next start` reads by default (the first four), on purpose.
 */
export declare const CHECK_ENV_FILES: readonly string[];
/** An app's settings, each on one list. At least one name on `off`, `blank` or `prefixes`. */
export interface NoSendLists {
    /**
     * A mode switch and the word that switches it off, `{ MESSAGE_MODE: "off" }`.
     * Every server gets that word. The check refuses to start on any other value
     * but an empty one (spaces and letter case aside), so a typo is refused too.
     */
    off?: Record<string, string>;
    /** Provider settings. Every server gets each as ""; the check refuses to start while one has a value. */
    blank?: readonly string[];
    /**
     * The start of a provider's names, `["PROVIDER_"]`: any name that starts so
     * is treated as one on `blank`, wherever it is found, unless it is on
     * another list. List the names the app reads on `blank` as well: a name
     * known by its prefix alone is not in `env`.
     */
    prefixes?: readonly string[];
    /**
     * Settings that send nothing by themselves (a directory lookup's). Every
     * server gets each as ""; they never stop the check.
     */
    quiet?: readonly string[];
}
export interface NoSend {
    /** Each `off` name with its safe word, each `blank` and `quiet` name as "". Spread it last. */
    env: Readonly<Record<string, string>>;
    /**
     * The environment for a server the check starts: what it is given, with the
     * send settings off, last. A name in it that starts with a prefix is blanked too.
     * `standIns` are made-up values for names on the `quiet` list, for the one
     * server whose check needs them; any other name throws.
     */
    withEnv<T extends Record<string, string | undefined>>(env: T, standIns?: Record<string, string>): T & Record<string, string>;
    /**
     * Why the browser check may not start, or null when it may: a setting that
     * could switch a send on, in `env` (the environment the check passes on) or
     * in an env file of `dir`: the app's own folder, where `next start` runs and
     * reads them. Names the setting and where, never its value. Throws when
     * `dir` holds no package.json.
     */
    refusal(env: Record<string, string | undefined>, dir: string): string | null;
}
/**
 * The two locks that keep an app's browser check from sending anything
 * (DESIGN-CONVENTIONS §8 "The browser check sends nothing"). Throws on a list
 * it does not know or of the wrong kind, a name listed twice, and lists that name no send setting.
 */
export declare function noSend(lists: NoSendLists): NoSend;
