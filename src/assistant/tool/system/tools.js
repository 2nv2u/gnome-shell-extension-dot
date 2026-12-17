/* =============================================================================================================
	Dot
==============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================ */

// The `system` service: the machine itself — state, storage, the devices
// installed inside and attached to it, services, the journal, package updates
// and the processes on it. The readers live beside these definitions; nothing
// here is direct by default.

import { I18n } from "../../i18n.js";
import { NO_ARGS } from "../schema.js";
import { ProcessTable } from "../desktop/processTable.js";
import { DeviceExternal } from "./deviceExternal.js";
import { DeviceInternal } from "./deviceInternal.js";
import { Logs } from "./logs.js";
import { Service } from "./service.js";
import { Storage } from "./storage.js";
import { SystemState } from "./state.js";
import { Updates } from "./updates.js";

export class SystemTools {
  static TITLE = "System tools";

  // [{name, description, parameters, handler}], the shape the tool table consumes.
  definitions() {
    return [
      {
        name: "state_get",
        description:
          "Machine state in one read: cpu usage and load, memory and swap, " +
          "network and disk throughput, gpu and vram, filesystem capacity, " +
          "uptime, temperatures, fans, hostname, os, kernel. Plus session " +
          "settings (volume, brightness, wifi, bluetooth, night light, dnd) " +
          "and, with shell on, battery, workspace, active window.",
        parameters: NO_ARGS,
        handler: () => SystemState.snapshot(),
      },
      {
        name: "storage_list",
        description:
          "List the storage devices: name, size, type, mountpoint, filesystem, " +
          "model — the whole tree, children beside their parents.",
        parameters: NO_ARGS,
        handler: () => Storage.list(),
      },
      {
        name: "storage_get",
        description:
          "One storage device's row and, if mounted, its filesystem's free " +
          "space. Name from storage_list.",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string", description: "Device name, e.g. nvme0n1" },
          },
          required: ["name"],
        },
        handler: (args) => Storage.get(args.name),
      },
      {
        name: "device_external_list",
        description:
          "Devices attached to the machine: USB, Thunderbolt, Bluetooth, " +
          "printers. A section whose tool is absent is left out, not an error.",
        parameters: NO_ARGS,
        handler: () => DeviceExternal.list(),
      },
      {
        name: "device_external_get",
        description:
          "One attached device's detail by name; kind picks the device type, " +
          "left out the name is searched across the listings.",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string", description: "Device name, address or id" },
            kind: {
              type: "string",
              enum: DeviceExternal.KINDS,
              description: "usb, thunderbolt, bluetooth or printer",
            },
          },
          required: ["name"],
        },
        handler: (args) => DeviceExternal.get(args.name, args.kind || ""),
      },
      {
        name: "device_internal_list",
        description:
          "Hardware installed inside the machine, on the internal bus: the " +
          "PCI devices — slot, class, description.",
        parameters: NO_ARGS,
        handler: () => DeviceInternal.list(),
      },
      {
        name: "device_internal_get",
        description:
          "One installed device's full detail and its kernel driver. Slot from " +
          "device_internal_list.",
        parameters: {
          type: "object",
          properties: {
            slot: { type: "string", description: "Slot address, e.g. 00:1f.3" },
          },
          required: ["slot"],
        },
        handler: (args) => DeviceInternal.get(args.slot),
      },
      {
        name: "service_list",
        description:
          "List systemd service units: unit, load, active, sub-state, " +
          "description. user reads user units, filter narrows by unit name.",
        parameters: {
          type: "object",
          properties: {
            user: { type: "boolean", description: "Read the user units" },
            filter: { type: "string", description: "Unit name substring" },
          },
        },
        handler: (args) => Service.list(args.user === true, args.filter || ""),
      },
      {
        name: "service_get",
        description:
          "One service unit's status, the detail an admin reads. user reads " +
          "user units.",
        parameters: {
          type: "object",
          properties: {
            unit: { type: "string", description: "Unit name from service_list" },
            user: { type: "boolean", description: "Read the user units" },
          },
          required: ["unit"],
        },
        handler: (args) => Service.get(args.unit, args.user === true),
      },
      {
        name: "service_act",
        description:
          "Start, stop, restart, enable or disable one service unit. user acts " +
          "on user units; a system unit may need confirmation.",
        parameters: {
          type: "object",
          properties: {
            unit: { type: "string", description: "Unit name from service_list" },
            action: {
              type: "string",
              enum: Service.ACTIONS,
              description: "start, stop, restart, enable or disable",
            },
            user: { type: "boolean", description: "Act on the user units" },
          },
          required: ["unit", "action"],
        },
        handler: (args) =>
          Service.act(args.unit, args.action, args.user === true),
      },
      {
        name: "log_get",
        description:
          "Read the journal, the machine's own log: last lines, a unit filter, " +
          "user or system journal. The system journal needs the adm group.",
        parameters: {
          type: "object",
          properties: {
            lines: { type: "integer", description: "How many, at most 500" },
            unit: { type: "string", description: "A systemd unit to follow" },
            user: { type: "boolean", description: "Read the user journal" },
          },
        },
        handler: (args) =>
          Logs.get(args.lines, args.unit || "", args.user === true),
      },
      {
        name: "updates_list",
        description:
          "List available package updates from the package manager's cache " +
          "(dnf or apt). Read-only; installing needs root and is not here.",
        parameters: NO_ARGS,
        handler: () => Updates.list(),
      },
      {
        name: "process_list",
        description:
          "List running processes: pid, name, app, user, cpu and memory " +
          "share, command line.",
        parameters: {
          type: "object",
          properties: {
            filter: { type: "string", description: "Name or command" },
            limit: { type: "integer", description: "Max results" },
            sort: {
              type: "string",
              enum: ["cpu", "mem"],
              description: "Defaults to cpu",
            },
          },
        },
        handler: (args) =>
          ProcessTable.list(args.filter || "", args.limit, args.sort),
      },
      {
        name: "process_kill",
        description:
          "Send a signal to a process by pid (preferred) or exact name. TERM " +
          "asks it to quit, KILL forces it.",
        parameters: {
          type: "object",
          properties: {
            pid: { type: "integer" },
            name: { type: "string" },
            signal: { type: "string", enum: ["TERM", "KILL", "HUP"] },
          },
        },
        ask: [
          I18n._("Stop a process?"),
          I18n._("Dot wants to kill a running process."),
        ],
        handler: (args) =>
          ProcessTable.kill(args.pid ?? null, args.name || "", args.signal),
      },
    ];
  }
}