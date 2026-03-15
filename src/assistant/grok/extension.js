/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import { Assistant as BaseAssistant } from "../extension.js";

export class Assistant extends BaseAssistant {
    constructor(extension) {
        super(extension, "chatgpt", "https://chatgpt.com");
    }
}
