/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import { WebviewAssistant } from "../application.js";

export class Assistant extends WebviewAssistant {
    _script(script, input, type, execute) {
        script.push("document.href='/';");
        script.push(
            "var pasteEvent = new ClipboardEvent('paste', {clipboardData:new DataTransfer()});"
        );
        script.push(
            "pasteEvent.clipboardData.setData('" + type + "'," + input + ");"
        );
        script.push(
            "document.getElementById('prompt-textarea').dispatchEvent(pasteEvent);"
        );
        if (execute) {
            script.push(
                "setTimeout(()=>{document.getElementById('composer-submit-button').click();},100);"
            );
        }
        return script;
    }
}
