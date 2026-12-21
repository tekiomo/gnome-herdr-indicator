// Shows the coding agents running in Herdr in the top bar:
// how many need you, finished, or are working, and a menu to jump to one.
//
// The agent list comes from the first line of `hc events`, which lists every
// terminal. A long-running `hc events` prints a line on every change, and each
// line triggers a fresh read of that list (debounced).

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {dotStatus, summarize} from './lib/model.js';

const REFRESH_DELAY_MS = 250;
const POLL_INTERVAL_S = 60;
const RESTART_DELAY_S = 5;
const WINDOW_WAIT_MS = 250;
const WINDOW_WAIT_TRIES = 40;
const FOCUS_RETRY_MS = 500;
const FOCUS_TRIES = 5;


function findProgram(name) {
    return GLib.find_program_in_path(name) ??
        [GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', name])]
            .find(p => GLib.file_test(p, GLib.FileTest.IS_EXECUTABLE)) ??
        null;
}

const HerdrIndicator = GObject.registerClass(
class HerdrIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, 'Herdr agents');
        this._extension = extension;
        this._cancellable = new Gio.Cancellable();
        this._eventsProc = null;
        this._refreshId = 0;
        this._pollId = 0;
        this._restartId = 0;
        this._windowWaitId = 0;
        this._focusRetryId = 0;
        this._focusRequest = 0;
        this._pendingAddress = null;
        this._refreshing = false;
        this._menuStale = false;
        this._refreshAgain = false;
        this._summary = null;
        this._error = null;

        this.add_style_class_name('herdr-indicator');
        // While an agent is blocked (red) or done (blue), a dot sits on the
        // icon's lower right corner, in a hole cut out of the icon, like the
        // unread mark on Slack's icon.
        // Centred rather than stretched to the panel's height, so the box is
        // just the icon's size and the dot lands on the icon's corner.
        const box = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._sheepIcon = Gio.icon_new_for_string(
            `${extension.path}/icons/herdr-indicator-symbolic.svg`);
        this._badgeIcon = Gio.icon_new_for_string(
            `${extension.path}/icons/herdr-indicator-badge-symbolic.svg`);
        this._warningIcon = new Gio.ThemedIcon({name: 'dialog-warning-symbolic'});
        this._icon = new St.Icon({
            gicon: this._sheepIcon,
            style_class: 'system-status-icon herdr-indicator-icon',
        });
        box.add_child(this._icon);
        this._dot = new St.Widget({
            style_class: 'herdr-indicator-dot',
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.END,
            x_expand: true,
            y_expand: true,
            visible: false,
        });
        box.add_child(this._dot);
        this.add_child(box);

        this._hc = findProgram('hc');
        this._herdrApp = findProgram('herdr-app');

        // The menu is kept current while closed, by the refreshes that
        // `hc events` triggers. While it is open it is left alone: rebuilding
        // would drop the hover and keyboard focus, and a click could land on
        // a destroyed item. Changes seen meanwhile are applied on close.
        this.menu.connect('open-state-changed', (_menu, open) => {
            if (!open && this._menuStale)
                this._buildMenu();
        });

        this._render();
        this._startEvents();
        this._refresh();
        this._pollId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, POLL_INTERVAL_S, () => {
            this._scheduleRefresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    // --- reading Herdr -----------------------------------------------------

    _startEvents() {
        if (!this._hc) {
            this._setError('hc (herdr-core) was not found in PATH or ~/.local/bin');
            return;
        }
        let proc;
        try {
            proc = Gio.Subprocess.new([this._hc, 'events'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch (e) {
            this._setError(`hc events: ${e.message}`);
            this._scheduleRestart();
            return;
        }
        this._eventsProc = proc;
        const stream = new Gio.DataInputStream({
            base_stream: proc.get_stdout_pipe(),
            close_base_stream: true,
        });
        this._readEventLine(proc, stream);
    }

    _readEventLine(proc, stream) {
        stream.read_line_async(GLib.PRIORITY_DEFAULT, this._cancellable, (s, res) => {
            // Only the arrival of a line matters, so read bytes: decoding as
            // UTF-8 would throw on a stray byte in, say, a terminal title.
            let line = null;
            try {
                [line] = s.read_line_finish(res);
            } catch (e) {
                if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                    this._closeStream(stream);
                    return;
                }
            }
            if (line === null) {
                // hc events ended (the herdr-core server stopped or restarted)
                // or its pipe failed; make sure it is gone before starting anew.
                // Closing the stream also closes the pipe, so restarts don't
                // keep descriptors open until garbage collection.
                this._closeStream(stream);
                proc.force_exit();
                if (this._eventsProc === proc)
                    this._eventsProc = null;
                this._scheduleRefresh();
                this._scheduleRestart();
                return;
            }
            this._scheduleRefresh();
            this._readEventLine(proc, stream);
        });
    }

    _closeStream(stream) {
        try {
            stream.close(null);
        } catch (e) {
            console.warn(`Herdr indicator: closing hc events output: ${e.message}`);
        }
    }

    _scheduleRestart() {
        if (this._restartId || this._cancellable.is_cancelled())
            return;
        this._restartId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, RESTART_DELAY_S, () => {
            this._restartId = 0;
            this._startEvents();
            return GLib.SOURCE_REMOVE;
        });
    }

    _scheduleRefresh() {
        if (this._refreshId)
            return;
        this._refreshId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REFRESH_DELAY_MS, () => {
            this._refreshId = 0;
            this._refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Reads the first line of a fresh `hc events`: the list of every terminal
    // with its status, turn and labels. `hc ls` lacks the `herdr.seen` label
    // that tells a done agent the person has already looked at.
    _refresh() {
        if (!this._hc)
            return;
        if (this._refreshing) {
            this._refreshAgain = true;
            return;
        }
        this._refreshing = true;

        let proc;
        try {
            proc = Gio.Subprocess.new([this._hc, 'events'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch (e) {
            this._refreshing = false;
            this._setError(`hc events: ${e.message}`);
            return;
        }
        const stream = new Gio.DataInputStream({
            base_stream: proc.get_stdout_pipe(),
            close_base_stream: true,
        });
        stream.read_line_async(GLib.PRIORITY_DEFAULT, this._cancellable, (s, res) => {
            this._refreshing = false;
            let cancelled = false;
            try {
                const [line] = s.read_line_finish(res);
                if (line === null)
                    throw new Error('ended without listing the terminals');
                this._summary = summarize(new TextDecoder().decode(line));
                this._error = null;
            } catch (e) {
                cancelled = e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) ?? false;
                if (!cancelled) {
                    this._summary = null;
                    this._error = `hc events: ${e.message}`;
                }
            }
            this._closeStream(stream);
            proc.force_exit();
            if (cancelled)
                return;
            this._render();
            if (this._refreshAgain) {
                this._refreshAgain = false;
                this._scheduleRefresh();
            }
        });
    }

    _setError(message) {
        this._error = message;
        this._summary = null;
        this._render();
    }

    // --- drawing -----------------------------------------------------------

    _render() {
        const dot = this._error ? null : dotStatus(this._summary?.counts);
        this._icon.gicon = this._error ? this._warningIcon
            : dot ? this._badgeIcon : this._sheepIcon;
        this._dot.style_class = dot
            ? `herdr-indicator-dot herdr-indicator-dot-${dot}` : 'herdr-indicator-dot';
        this._dot.visible = dot !== null;

        if (this.menu.isOpen)
            this._menuStale = true;
        else
            this._buildMenu();
    }

    _buildMenu() {
        this._menuStale = false;
        this.menu.removeAll();

        if (this._error) {
            const item = new PopupMenu.PopupMenuItem(this._error, {reactive: false});
            item.label.clutter_text.line_wrap = true;
            this.menu.addMenuItem(item);
        } else if (!this._summary) {
            this.menu.addMenuItem(new PopupMenu.PopupMenuItem('Loading\u2026', {reactive: false}));
        } else if (this._summary.agents.length === 0) {
            this.menu.addMenuItem(new PopupMenu.PopupMenuItem('No agents running', {reactive: false}));
        } else {
            let current = null;
            for (const agent of this._summary.agents) {
                if (agent.status !== current) {
                    current = agent.status;
                    // Herdr's own status names, capitalized.
                    const title = current.charAt(0).toUpperCase() + current.slice(1);
                    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem(
                        `${title} (${this._summary.counts[current] ?? 0})`));
                }
                const item = new PopupMenu.PopupMenuItem(agent.label);
                item.connect('activate', () => this._focusAgent(agent.address));
                this.menu.addMenuItem(item);
            }
        }

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const open = new PopupMenu.PopupMenuItem('Open Herdr');
        open.connect('activate', () => this._focusAgent(null));
        this.menu.addMenuItem(open);
    }

    // --- acting ------------------------------------------------------------

    // Herdr's main window: mods can open windows of their own, so dialogs
    // and other transient windows are skipped and the most recently used
    // normal window wins.
    _herdrWindow() {
        return global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null)
            .find(win => win.get_window_type() === Meta.WindowType.NORMAL &&
                !win.get_transient_for() &&
                (/herdr/i.test(win.get_wm_class() ?? '') ||
                 /herdr/i.test(win.get_gtk_application_id?.() ?? ''))) ?? null;
    }

    _focusAgent(address) {
        if (!this._herdrApp) {
            Main.notify('Herdr indicator', 'herdr-app was not found in PATH or ~/.local/bin');
            return;
        }
        if (this._windowWaitId) {
            // herdr-app is already starting: show this agent once it is up.
            this._pendingAddress = address;
            return;
        }
        const win = this._herdrWindow();
        if (win) {
            this._showAgent(win, address);
            return;
        }
        // agent.focus goes to an open window, so open one first and send it
        // once the window is there.
        try {
            Gio.Subprocess.new([this._herdrApp], Gio.SubprocessFlags.NONE);
        } catch (e) {
            Main.notify('Herdr indicator', e.message);
            return;
        }
        this._pendingAddress = address;
        let tries = 0;
        this._windowWaitId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, WINDOW_WAIT_MS, () => {
            const found = this._herdrWindow();
            if (!found && ++tries < WINDOW_WAIT_TRIES)
                return GLib.SOURCE_CONTINUE;
            this._windowWaitId = 0;
            if (found) {
                this._showAgent(found, this._pendingAddress);
            } else {
                Main.notify('Herdr indicator',
                    `Herdr did not open a window within ${WINDOW_WAIT_MS * WINDOW_WAIT_TRIES / 1000} s`);
            }
            this._pendingAddress = null;
            return GLib.SOURCE_REMOVE;
        });
    }

    _showAgent(win, address) {
        // A newer pick replaces any agent.focus still being retried.
        this._focusRequest++;
        if (this._focusRetryId) {
            GLib.source_remove(this._focusRetryId);
            this._focusRetryId = 0;
        }
        Main.activateWindow(win);
        if (address)
            this._sendFocus(address, 0, this._focusRequest);
    }

    // A window that has just opened may not take commands yet, so a failed
    // agent.focus is retried for a short while before it is reported.
    _sendFocus(address, attempt, request) {
        let proc;
        try {
            proc = Gio.Subprocess.new([this._herdrApp, 'do', 'agent.focus', '--terminal', address],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        } catch (e) {
            Main.notify('Herdr indicator', e.message);
            return;
        }
        proc.communicate_utf8_async(null, this._cancellable, (p, res) => {
            if (request !== this._focusRequest)
                return;
            let message;
            try {
                const [, stdout, stderr] = p.communicate_utf8_finish(res);
                if (p.get_successful())
                    return;
                message = (stderr || stdout)?.trim() || `exit code ${p.get_exit_status()}`;
            } catch (e) {
                if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    return;
                message = e.message;
            }
            if (attempt + 1 < FOCUS_TRIES) {
                this._focusRetryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FOCUS_RETRY_MS, () => {
                    this._focusRetryId = 0;
                    this._sendFocus(address, attempt + 1, request);
                    return GLib.SOURCE_REMOVE;
                });
                return;
            }
            Main.notify('Herdr indicator', `Could not show ${address}: ${message}`);
        });
    }

    destroy() {
        this._cancellable.cancel();
        this._eventsProc?.force_exit();
        this._eventsProc = null;
        for (const id of [this._refreshId, this._pollId, this._restartId,
            this._windowWaitId, this._focusRetryId]) {
            if (id)
                GLib.source_remove(id);
        }
        this._refreshId = this._pollId = this._restartId = 0;
        this._windowWaitId = this._focusRetryId = 0;
        super.destroy();
    }
});

export default class HerdrIndicatorExtension extends Extension {
    enable() {
        this._indicator = new HerdrIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
