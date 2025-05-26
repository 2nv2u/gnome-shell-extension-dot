/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import { bytesArrToBase64 } from "../utils.js";

const LOG_PREFIX = "ai-assistant-application:";

export class Assistant {
    constructor(application) {
        this.application = application;
    }

    ask(input, type, execute) {
        console.error(LOG_PREFIX, "Needs implementation...");
    }

    destroy() {
        this.application.quit();
    }
}

export class WebviewAssistant extends Assistant {
    ask(input, type, execute) {
        let script = [];
        if (type == "image/png") {
            // script = this._script(
            //     script,
            //     `<img src="data:image/png;base64,${bytesArrToBase64(input)}">`,
            //     "text/html",
            //     execute
            // );
            script = this._script(
                script,
                "new Blob([Uint8Array.fromBase64('" +
                    bytesArrToBase64(input) +
                    "')], {type: 'image/png'})",
                type,
                execute
            );
        } else {
            script = this._script(
                script,
                "`" +
                    new TextDecoder()
                        .decode(input)
                        .replaceAll("`", "\\`")
                        .replaceAll("$", "\\$") +
                    "`",
                type,
                execute
            );
        }
        if (Array.isArray(script)) script = script.join(" ");
        script = "(()=>{" + script + "}).call();";
        // console.error(LOG_PREFIX, type, execute, script);
        if (this.application.webView) {
            this.application.webView.evaluate_javascript(
                script,
                -1,
                null,
                null,
                null,
                (webkit, result) => {
                    console.debug(
                        LOG_PREFIX,
                        webkit.evaluate_javascript_finish(result)
                    );
                }
            );
        }
    }
}

export class APIAssistant extends Assistant {
    ask(input, type, execute) {
        // API Calls
    }
}
