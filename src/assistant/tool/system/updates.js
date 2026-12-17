/* =============================================================================================================
	Dot
==============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================ */

import { Runner } from "../desktop/runner.js";

// Package updates, read from the package manager's own cached metadata. The
// distro-neutral layer is PackageKit (what GNOME Software rides), but its
// transaction lifecycle is async and a fresh refresh needs polkit, so the read
// runs the manager each distro already has: `dnf check-update`, `apt list
// --upgradable`. Install and remove stay out; they need root.
export class Updates {
  static list() {
    if (Runner.run(["dnf", "--version"])[0]) {
      return Updates.#dnf();
    }
    if (Runner.run(["apt", "--version"])[0]) {
      return Updates.#apt();
    }
    return "Error: no package manager found, neither dnf nor apt answers";
  }

  // `dnf check-update` exits 100 when updates wait, 0 when none; Runner reports
  // only exit 0 as ok, so a non-empty answer on a non-zero exit is the table.
  static #dnf() {
    const [ok, out, err] = Runner.run(["dnf", "check-update"]);
    if (ok) {
      return "No package updates available.";
    }
    if (out.trim()) {
      return out;
    }
    return `Error: dnf check-update failed: ${err || "no output"}`;
  }

  static #apt() {
    const [ok, out, err] = Runner.run(["apt", "list", "--upgradable"]);
    if (!ok) {
      return `Error: apt list --upgradable failed: ${err || "no output"}`;
    }
    const lines = out
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("Listing"));
    return lines.length ? lines.join("\n") : "No package updates available.";
  }
}