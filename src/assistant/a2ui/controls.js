/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// The input half of the builder, one widget per control; the display half stays in view.js.

import Gdk from "gi://Gdk?version=4.0";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk?version=4.0";

import { I18n } from "../i18n.js";
import { A2Catalog } from "./catalog.js";
import { A2Values } from "./values.js";

const LOG_PREFIX = "dot-a2ui:";

export class A2Controls {
  // The builder: the surface, the options, the field record and the node
  // dispatch a Button's child goes through.
  constructor(builder) {
    this.builder = builder;
  }

  // A `multipleSelection` picker is no one-press act, so it carries its own Send unless a
  // Button already is the act; the popup's OK collects ticks.
  static needsSend(commit, component, surface) {
    return (
      Boolean(commit) &&
      (component || {}).variant === "multipleSelection" &&
      !surface.controls().some((one) => one.component === "Button")
    );
  }

  // The controls, with `inputs` off every one is a refusal the catalog already
  // answered, so reaching here is a bug worth a line, not a widget.
  control(component) {
    if (!this.builder._inputs) {
      console.warn(
        LOG_PREFIX,
        `${component.component} is a control, not drawn in the stream`,
      );
      return null;
    }
    switch (component.component) {
      case "TextField":
        return this.#entry(component);
      case "NumberField":
        return this.#number(component);
      case "DatePicker":
        return this.#date(component);
      case "ColorPicker":
        return this.#color(component);
      case "FilePicker":
        return this.#file(component);
      case "CheckBox":
        return this.#check(component);
      case "ChoicePicker":
        return this.#picker(component);
      case "Slider":
        return this.#slider(component);
      case "Button":
        return this.#button(component);
      default:
        console.warn(LOG_PREFIX, `no builder for ${component.component}`);
        return null;
    }
  }

  #entry(component) {
    const entry = new Gtk.Entry({
      hexpand: true,
      text: A2Values.text(this.builder._surface.value(component, "value", "")),
    });
    // Enter answers the whole form: most asks are one thing.
    entry.connect("activate", () => {
      if (this.builder._onActivate) {
        this.builder._onActivate();
      }
    });
    entry.connect("changed", () => {
      this.builder._surface.write(component, "value", entry.get_text().trim());
      this.#changed();
    });
    const read = () => entry.get_text().trim();
    return this.builder.field(component, entry, entry, read, () => read() !== "");
  }

  // `NumberField`, Dot's addition (custom/catalog.js); its widget lives here because a
  // control records a field the ask popup reads. Whole numbers unless the default has a decimal.
  #number(component) {
    const from = Number(this.builder._surface.value(component, "value", 0));
    const whole = Number.isFinite(from) && Number.isInteger(from);
    const digits = whole ? 0 : 2;
    const step = Number(component.steps) || (whole ? 1 : 0.1);
    const lower = Number.isFinite(Number(component.min))
      ? Number(component.min)
      : -1e9;
    const upper = Number.isFinite(Number(component.max))
      ? Number(component.max)
      : 1e9;
    const spin = new Gtk.SpinButton({
      adjustment: new Gtk.Adjustment({
        lower,
        upper,
        value: Math.min(
          Math.max(Number.isFinite(from) ? from : 0, lower),
          upper,
        ),
        step_increment: step,
        page_increment: step * 10,
      }),
      digits,
      climb_rate: 1,
      numeric: true,
    });
    spin.connect("activate", () => {
      if (this.builder._onActivate) {
        this.builder._onActivate();
      }
    });
    spin.connect("value-changed", () => {
      this.builder._surface.write(component, "value", spin.get_value());
      this.#changed();
    });
    const read = () =>
      digits
        ? String(Number(spin.get_value().toFixed(digits)))
        : String(Math.round(spin.get_value()));
    // A number is answered from the moment it exists: 0 is an answer.
    return this.builder.field(component, spin, spin, read, () => true);
  }

  // `DatePicker`: a date on GtkCalendar, the value an ISO date string, date-only.
  #date(component) {
    const calendar = new Gtk.Calendar();
    const saved = A2Values.text(this.builder._surface.value(component, "value", ""));
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(saved.trim());
    if (match) {
      // Noon keeps the date off a DST boundary; the calendar reads it local.
      const date = GLib.DateTime.new_local(
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
        12,
        0,
        0,
      );
      if (date) {
        calendar.set_date(date);
      }
    }
    // The pick as an ISO date string, "" until a day stands.
    const pick = () => {
      const date = calendar.get_day() ? calendar.get_date() : null;
      return date ? date.format("%Y-%m-%d") : "";
    };
    calendar.connect("day-selected", () => {
      this.builder._surface.write(component, "value", pick());
      this.#changed();
    });
    return this.builder.field(component, calendar, calendar, pick, () => pick() !== "");
  }

  // `ColorPicker`: a color on GtkColorButton, the value an "rgb(r, g, b)" string in the model.
  #color(component) {
    const button = new Gtk.ColorButton();
    const saved = A2Values.text(this.builder._surface.value(component, "value", ""));
    const rgba = new Gdk.RGBA();
    if (saved && rgba.parse(saved)) {
      button.set_rgba(rgba);
    }
    button.connect("color-set", () => {
      this.builder._surface.write(component, "value", button.get_rgba().to_string());
      this.#changed();
    });
    // The data model holds the color, "" until one is set: GtkColorButton always
    // shows a swatch, so the model, not the widget, is the verdict on answered.
    const read = () =>
      A2Values.text(this.builder._surface.value(component, "value", ""));
    return this.builder.field(component, button, button, read, () => read() !== "");
  }

  // `FilePicker`: asks the host to pick a file, the value a workspace path; function-agnostic.
  #file(component) {
    if (!this.builder._pickFile) {
      console.warn(
        LOG_PREFIX,
        `a FilePicker "${component.id}" has no host to pick through, not drawn`,
      );
      return null;
    }
    const read = () =>
      A2Values.text(this.builder._surface.value(component, "value", ""));
    const button = new Gtk.Button({ label: read() || I18n._("Choose a file…") });
    button.connect("clicked", () => {
      this.builder._pickFile(component);
    });
    return this.builder.field(component, button, button, read, () => read() !== "");
  }

  // The tick, and the word beside it as a label of ours (`child:`, never
  // `label:`), GtkCheckButton since 4.0.
  #check(component) {
    const check = new Gtk.CheckButton({
      child: this.builder.label(this.builder._surface.value(component, "label", "")),
      active: Boolean(this.builder._surface.value(component, "value", false)),
    });
    check.connect("toggled", () => {
      this.builder._surface.write(component, "value", check.get_active());
      this.#changed();
    });
    // A "no" is an answer; only Cancel means "no answer".
    this.builder.fields.push({
      id: component.id,
      component,
      input: check,
      read: () => check.get_active(),
      answered: () => this.builder._surface.checks(component),
    });
    return check;
  }

  // Radios are a grouped `Gtk.CheckButton` (GTK4 has no RadioButton), chips are
  // toggles, and in a press form one Button per option.
  #picker(component) {
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 6,
    });
    const label = A2Values.text(this.builder._surface.value(component, "label", ""));
    if (label) {
      box.append(this.builder.label(label));
    }
    const multiple = component.variant === "multipleSelection";
    const chips = component.displayStyle === "chips";
    const press = Boolean(this.builder._commit) && A2Catalog.answersOnPress(component);
    const chosen = new Set(
      A2Values.list(this.builder._surface.value(component, "value", [])),
    );
    const options = (component.options || []).map((option) => ({
      value: String((option || {}).value ?? (option || {}).label ?? ""),
      label: A2Values.text(this.builder._surface.value(option, "label", "")),
    }));
    // A `multipleSelection` picker is no one-press control: in the band nothing else would
    // send its ticks, so it carries its own act, the model's event or the band's fallback.
    const send = A2Controls.needsSend(this.builder._commit, component, this.builder._surface)
      ? new Gtk.Button({ label: I18n._("Send") })
      : null;
    if (send) {
      // Nothing goes until something stands, the gate the popup's OK waits on.
      send.set_sensitive(chosen.size > 0);
      send.connect("clicked", () => {
        if (this.builder._commit) {
          this.builder._commit(null, component);
        }
      });
    }
    const line = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 6,
      css_classes: chips ? ["a2ui-chips"] : [],
    });
    const rows = [];
    let leader = null;
    // The option the row's `default` marks gets focus: a host presses what is
    // focused, so the answer is the expected one, not the first drawn.
    let suggested = null;
    for (const option of options) {
      if (!option.value) {
        continue;
      }
      const active = chosen.has(option.value);
      const row = press
        ? new Gtk.Button({ label: option.label })
        : chips
          ? new Gtk.ToggleButton({ label: option.label, active })
          : new Gtk.CheckButton({ child: this.builder.label(option.label), active });
      if (press) {
        if (active) {
          row.add_css_class("suggested-action");
          suggested = suggested || row;
        }
        row.connect("clicked", () => {
          chosen.clear();
          chosen.add(option.value);
          this.builder._surface.write(component, "value", option.value);
          if (this.builder._commit) {
            this.builder._commit(null, component);
          }
        });
      } else {
        if (!multiple && !chips) {
          if (leader) {
            row.set_group(leader);
          } else {
            leader = row;
          }
        }
        row.connect("toggled", () => {
          if (row.get_active()) {
            chosen.add(option.value);
            // A grouped set of radios does this on its own; the chips do not.
            if (!multiple && chips) {
              for (const other of rows) {
                if (other !== row) {
                  other.set_active(false);
                }
              }
            }
          } else {
            chosen.delete(option.value);
          }
          // One value for `mutuallyExclusive`, the list of ticks for
          // `multipleSelection`, the shape the protocol gives each variant.
          this.builder._surface.write(
            component,
            "value",
            multiple ? [...chosen] : ([...chosen][0] ?? null),
          );
          if (send) {
            send.set_sensitive(chosen.size > 0);
          }
          this.#changed();
        });
      }
      rows.push(row);
      (chips && !press ? line : box).append(row);
    }
    if (chips && !press) {
      box.append(line);
    }
    if (send) {
      box.append(send);
    }
    this.builder.fields.push({
      id: component.id,
      component,
      input: suggested || rows[0] || null,
      // The answer is the option's own words: the model asked in words and the
      // user answers in them.
      read: () =>
        options.map((one) => one.value).filter((one) => chosen.has(one)),
      answered: () => chosen.size > 0 && this.builder._surface.checks(component),
    });
    return box;
  }

  #slider(component) {
    const min = Number.isFinite(Number(component.min))
      ? Number(component.min)
      : 0;
    const max = Number.isFinite(Number(component.max))
      ? Number(component.max)
      : 1;
    const steps = Number(component.steps) || 0;
    const digits = steps > 1 && (max - min) % steps === 0 ? 0 : 2;
    const scale = Gtk.Scale.new_with_range(
      Gtk.Orientation.HORIZONTAL,
      min,
      max,
      steps > 0 ? (max - min) / steps : 0.1,
    );
    scale.set_draw_value(false);
    scale.set_round_digits(digits);
    scale.set_hexpand(true);
    const from = Number(this.builder._surface.value(component, "value", min));
    scale.set_value(Number.isFinite(from) ? from : min);
    scale.connect("value-changed", () => {
      this.builder._surface.write(component, "value", scale.get_value());
      this.#changed();
    });
    const label = A2Values.text(this.builder._surface.value(component, "label", ""));
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 6,
    });
    if (label) {
      box.append(this.builder.label(label));
    }
    box.append(scale);
    // A slider sits somewhere from the moment it exists, so it counts as
    // answered, the same verdict a spin button carries.
    return this.builder.field(
      component,
      box,
      scale,
      () => String(Number(scale.get_value().toFixed(digits))),
      () => true,
    );
  }

  // The one control that acts: its `context` resolves **at press time**, so the
  // value the user just typed travels, in a form the press **is** the answer.
  #button(component) {
    // A button that acts needs a host to act on: a control that cannot work is
    // removed, never left dead, so the read half draws none.
    if (!this.builder._commit) {
      console.warn(
        LOG_PREFIX,
        `a Button "${component.id}" has no host to answer it, not drawn`,
      );
      return null;
    }
    const inner = this.builder.node(this.builder._surface.child(component));
    const button = inner
      ? new Gtk.Button({ child: inner })
      : new Gtk.Button({
          label: A2Values.text(this.builder._surface.value(component, "label", "")),
        });
    if (component.variant === "primary") {
      button.add_css_class("suggested-action");
    } else if (component.variant === "borderless") {
      button.add_css_class("flat");
    }
    button.connect("clicked", () => {
      const action = this.builder._surface.context(component);
      // A press fires an event or a local act, the model's tool run, no turn
      //. Neither is a dead button; the host decides which.
      if (!action && !this.builder._surface.localAction(component)) {
        console.warn(LOG_PREFIX, `a Button "${component.id}" names no event`);
        return;
      }
      if (this.builder._commit) {
        this.builder._commit(action, component);
      }
    });
    return button;
  }

  #changed() {
    if (this._onChange) {
      this._onChange();
    }
  }
}
