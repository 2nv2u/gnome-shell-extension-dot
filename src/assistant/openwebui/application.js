/* =============================================================================================================
	AI Assistant 0.01
================================================================================================================

	GJS AI Assistant extension for gnome-shell.

	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import { WebviewAssistant } from "../application.js";

export class Assistant extends WebviewAssistant {
    _script(script, input, type, execute) {
        script.push(
            "document.getElementById('sidebar-new-chat-button').click();"
        );
        script.push(
            "var pasteEvent = new ClipboardEvent('paste', {clipboardData:new DataTransfer()});"
        );
        script.push(
            "pasteEvent.clipboardData.setData('" + type + "'," + input + ");"
        );
        script.push(
            "document.getElementById('chat-input-container').getElementsByClassName('tiptap')[0].dispatchEvent(pasteEvent);"
        );
        if (execute) {
            script.push(
                "setTimeout(()=>{document.getElementById('send-message-button').click();},100);"
            );
        }
        return script;
    }
}
