/* =============================================================================================================
	AI Assistant 1
================================================================================================================
	Copyright (c) 2025, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Soup from "gi://Soup";

// AIAssistant MCP server
export class Server {
    constructor(config) {
        config["host"] = "localhost";
        this._http = new Soup.Server();

        this._http.add_handler("/", (request, response) => {
            console.log(request);
            console.log(response);
        });
        // Start the server
        this._http.listen_all(config["port"], null);
    }
}
