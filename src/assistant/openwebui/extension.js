/* =============================================================================================================
	AI Assistant 0.01
================================================================================================================

	GJS AI Assistant extension for gnome-shell.

	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import { Assistant as BaseAssistant } from "../extension.js";

export class Assistant extends BaseAssistant {
    constructor(extension) {
        super(
            extension,
            "openwebui",
            extension.settings.get_string("assistant-uri")
        );
    }
}
