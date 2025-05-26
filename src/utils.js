/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import GLib from "gi://GLib";
const Signals = imports.signals;

export class Timer {
    constructor(
        timeout,
        recurring = false,
        priority = GLib.PRIORITY_DEFAULT_IDLE
    ) {
        this._timeout = timeout;
        this._recurring = recurring;
        this._priority = priority;
    }

    run(
        callback,
        timeout = this._timeout,
        recurring = this._recurring,
        priority = this._priority
    ) {
        this.cancel();
        this._run(callback, timeout, recurring, priority);
    }

    _run(callback, timeout, recurring, priority) {
        if (!this._source || recurring) {
            this._source = GLib.timeout_source_new(timeout);
            this._source.set_priority(priority);
            this._source.set_callback(() => {
                callback();
                if (recurring) {
                    this._run(callback, timeout, recurring, priority);
                } else {
                    return GLib.SOURCE_REMOVE;
                }
            });
        }
        this._source.attach(null);
    }

    cancel() {
        if (this._source) {
            this._source.destroy();
            this._source = null;
        }
    }

    static run(
        timeout,
        callback,
        recurring = false,
        priority = GLib.PRIORITY_DEFAULT
    ) {
        return new Timer(timeout, recurring, priority).run(callback);
    }
}

export class Emitter {}
Signals.addSignalMethods(Emitter.prototype);

export function bytesArrToBase64(arr) {
    const abc =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const bin = (n) => n.toString(2).padStart(8, 0);
    const l = arr.length;
    let result = "";

    for (let i = 0; i <= (l - 1) / 3; i++) {
        let c1 = i * 3 + 1 >= l;
        let c2 = i * 3 + 2 >= l;
        let chunk =
            bin(arr[3 * i]) +
            bin(c1 ? 0 : arr[3 * i + 1]) +
            bin(c2 ? 0 : arr[3 * i + 2]);
        let r = chunk
            .match(/.{1,6}/g)
            .map((x, j) =>
                j == 3 && c2 ? "=" : j == 2 && c1 ? "=" : abc[+("0b" + x)]
            );
        result += r.join("");
    }

    return result;
}
