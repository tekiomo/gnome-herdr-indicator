// Pure helpers that turn the terminal list of herdr-core (the first line of
// `hc events`) into what the indicator shows. No GNOME imports here, so the
// file can be tested with plain gjs.

// Most urgent first. A status missing from this list sorts last.
export const STATUS_ORDER = ['blocked', 'done', 'working', 'idle'];

const rank = status => {
    const i = STATUS_ORDER.indexOf(status);
    return i < 0 ? STATUS_ORDER.length : i;
};

const lastPathPart = path => {
    if (!path)
        return '';
    const parts = path.split('/').filter(p => p.length > 0);
    return parts.length > 0 ? parts[parts.length - 1] : '/';
};

/**
 * @param {object} terminal one entry of `terminals`
 * @returns {string} a short name for menus: Herdr's "space / tab" when known
 */
export function agentLabel(terminal) {
    return terminal.where || terminal.labels?.where ||
        lastPathPart(terminal.cwd) || terminal.address;
}

/**
 * The status as Herdr shows it. An agent stays `done` in herdr-core after the
 * person has looked at it; Herdr then records the turn it was seen at in the
 * `herdr.seen` label and shows the agent as `idle`.
 *
 * @param {object} terminal one entry of `terminals`
 * @returns {string|null} blocked, done, working, idle, or null for a shell
 */
export function agentStatus(terminal) {
    const status = typeof terminal.status === 'string'
        ? terminal.status
        : terminal.status?.state ?? null;
    const seen = Number(terminal.labels?.['herdr.seen']);
    if (status === 'done' && Number.isFinite(seen) && seen >= Number(terminal.turn))
        return 'idle';
    return status;
}

/**
 * Which status the dot on the icon stands for. An agent waiting for an answer
 * (`blocked`, "Needs you" in Herdr) comes before one that finished unseen
 * (`done`).
 *
 * @param {Object<string, number>} [counts] how many agents are in each status
 * @returns {'blocked'|'done'|null} null for no dot
 */
export function dotStatus(counts) {
    return ['blocked', 'done'].find(s => (counts?.[s] ?? 0) > 0) ?? null;
}

/**
 * @param {string} text JSON with a `terminals` list: the first line of
 *   `hc events` (or `hc ls --json`, which has no `herdr.seen` labels)
 * @returns {{agents: object[], counts: Object<string, number>}}
 *   live agents sorted by urgency, then by label; and how many are in each status
 */
export function summarize(text) {
    const data = JSON.parse(text);
    const terminals = Array.isArray(data?.terminals) ? data.terminals : [];

    const agents = terminals
        // Shells carry `agent` too (e.g. "zsh"), but only agents report a status.
        .filter(t => t.state === 'live' && agentStatus(t))
        .map(t => ({
            address: t.address,
            status: agentStatus(t),
            label: agentLabel(t),
        }))
        .sort((a, b) => rank(a.status) - rank(b.status) ||
            a.label.localeCompare(b.label));

    const counts = Object.fromEntries(STATUS_ORDER.map(s => [s, 0]));
    for (const a of agents)
        counts[a.status] = (counts[a.status] ?? 0) + 1;

    return {agents, counts};
}
