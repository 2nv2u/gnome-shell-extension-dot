/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// A2UI's components as this app's widgets, one builder for both halves, so the
// stream and the ask popup cannot drift.

import Gtk from "gi://Gtk?version=4.0";

import { Markdown } from "../markdown.js";
import { IconName } from "../window/iconName.js";
import { A2Values } from "./values.js";
import { A2Controls } from "./controls.js";
import { A2Chart } from "./custom/chart.js";
import { A2Stat } from "./custom/stat.js";
import { A2Sparkline } from "./custom/sparkline.js";
import { A2Banner } from "./custom/banner.js";
import { A2EmptyState } from "./custom/emptyState.js";

const LOG_PREFIX = "dot-a2ui:";

// A `child` cycle would recurse until the process dies; no surface a chat needs
// is anywhere near this wide.
const MAX_NODES = 200;

// The catalog's `variant` names for Text, as Pango sizes, the same ladder the
// answer's own headings use, so a surface and an answer set words alike.
const TEXT_VARIANTS = {
  h1: "x-large",
  h2: "large",
  h3: "large",
  h4: "medium",
  h5: "medium",
  caption: "small",
};

export class A2View {
  // `inputs` says which half draws, a control in the chat is a refusal;
  // `commit` is what lets a press answer, and without it no Button is drawn.
  static build(surface, options = {}) {
    return A2Builder.of(surface, options).build();
  }

  // A `multipleSelection` picker is no one-press act, so it carries its own Send unless a
  // Button already is the act; the verdict lives with the picker (controls.js).
  static needsSend(commit, component, surface) {
    return A2Controls.needsSend(commit, component, surface);
  }
}

class A2Builder {
  // {surface, inputs, commit, onChange, resolveUrl, activate, wrapChars, root, pickFile}
  static of(surface, options = {}) {
    return new A2Builder(surface, options);
  }

  constructor(surface, options) {
    this._surface = surface;
    this._rootId = options.root || null;
    this._inputs = Boolean(options.inputs);
    this._commit = options.commit || null;
    this._onChange = options.onChange || null;
    this._onActivate = options.activate || null;
    this._resolveUrl = options.resolveUrl || null;
    // The host that picks for a FilePicker; without it the control is not drawn.
    this._pickFile = options.pickFile || null;
    this._wrapChars = options.wrapChars || 0;
    // Every control this pass built, in tree order: the popup reads its answers
    // from these and decides what an unanswered one means.
    this.fields = [];
    this._nodes = 0;
    this._active = new Set();
    // The input family, one widget per control, holding this builder.
    this.controls = new A2Controls(this);
  }

  build() {
    const start = this._rootId
      ? this._surface.components.get(this._rootId)
      : this._surface.root();
    if (!start) {
      throw new Error(`no component is id "${this._rootId || "root"}"`);
    }
    const widget = this.node(start);
    if (!widget) {
      throw new Error("the surface's root could not be drawn");
    }
    return { widget, fields: this.fields };
  }

  // Dispatch, unknown and refused names never reach here: `A2Catalog.problems`
  // answers them as a failed call before a widget is built.
  node(component) {
    if (!component) {
      return null;
    }
    if (this._nodes >= MAX_NODES) {
      console.warn(LOG_PREFIX, `a surface is over ${MAX_NODES} components`);
      return null;
    }
    const id = component.id;
    if (typeof id === "string") {
      // A `child` cycle is the one thing in a model-written tree that recurses
      // forever, and a dangling-reference check would not catch it.
      if (this._active.has(id)) {
        console.warn(LOG_PREFIX, `${component.component} "${id}" holds itself`);
        return null;
      }
      this._active.add(id);
    }
    this._nodes += 1;
    const widget = this.#build(component);
    this._active.delete(id);
    return widget;
  }

  #build(component) {
    switch (component.component) {
      case "Text":
        return this.#text(component);
      case "Icon":
        return this.#icon(component);
      case "Image":
        return this.#image(component);
      case "Row":
        return this.#line(component, Gtk.Orientation.HORIZONTAL);
      case "Column":
        return this.#line(component, Gtk.Orientation.VERTICAL);
      case "List":
        return this.#list(component);
      case "Card":
        return this.#card(component);
      case "Tabs":
        return this.#tabs(component);
      case "Divider":
        return this.#divider(component);
      // Dot's visuals, the custom package owns what they draw, and the basic
      // catalog has no entry for any of them (custom/catalog.js).
      case "BarChart":
        return A2Chart.build(this._surface, component);
      case "Stat":
        return A2Stat.build(this._surface, component);
      case "Sparkline":
        return A2Sparkline.build(this._surface, component);
      case "StatusBanner":
        return A2Banner.build(this._surface, component);
      case "EmptyState":
        return A2EmptyState.build(this._surface, component);
      default:
        return this.controls.control(component);
    }
  }

  #text(component) {
    const text = A2Values.text(this._surface.value(component, "text", ""));
    const size = TEXT_VARIANTS[component.variant] || null;
    const body = Markdown.inlineEsc(text);
    const label = new Gtk.Label({
      wrap: true,
      xalign: 0,
      yalign: 0,
      use_markup: true,
      label: size ? `<span size="${size}">${body}</span>` : body,
    });
    if (size) {
      label.add_css_class("heading");
    }
    A2Builder._wrapWidth(label, this._wrapChars);
    return label;
  }

  // The one line length a model's words are capped at, in Pango units, letters,
  // not pixels.
  static _wrapWidth(label, chars) {
    if (chars) {
      label.max_width_chars = chars;
    }
  }

  // A glyph this process does not draw is asked from the session's icon theme,
  // never guessed (window/iconName.js).
  #icon(component) {
    // `name` is a property like any other, the protocol also carries it as a
    // binding, and a `{"@path": "/icon"}` payload names an icon the model chose.
    const name = A2Values.text(this._surface.value(component, "name", ""));
    if (!name) {
      return null;
    }
    return new Gtk.Image({
      icon_name: IconName.pick(
        [name, `${name}-symbolic`, "image-missing-symbolic"],
        `an a2ui Icon "${name}"`,
      ),
    });
  }

  // Drawn only when `resolveUrl` says this chat may show it, a surface cannot
  // reach the network through a widget.
  #image(component) {
    const url = A2Values.text(this._surface.value(component, "url", ""));
    const path = this._resolveUrl ? this._resolveUrl(url) : null;
    if (!path) {
      console.warn(
        LOG_PREFIX,
        `an a2ui Image points outside this chat, not drawn: ${url}`,
      );
      return null;
    }
    const picture = new Gtk.Picture();
    picture.set_filename(path);
    picture.set_content_fit(Gtk.ContentFit.CONTAIN);
    picture.set_can_shrink(true);
    return picture;
  }

  #line(component, orientation) {
    const box = new Gtk.Box({
      orientation,
      spacing: Number.isFinite(Number(component.spacing))
        ? Number(component.spacing)
        : 8,
    });
    // A row made entirely of cards splits the band evenly: each card takes an
    // equal share instead of sizing to its content and squeezing unevenly.
    if (
      orientation === Gtk.Orientation.HORIZONTAL &&
      this.#allCards(component)
    ) {
      box.homogeneous = true;
    }
    this.#fill(box, component, orientation);
    return box;
  }

  // The children are all cards: the one case a row splits its width evenly.
  #allCards(component) {
    const children = this._surface.children(component);
    return (
      children.length > 1 && children.every((one) => one.component === "Card")
    );
  }

  // Undrawable children are left out, not replaced by an empty slot. `weight` is
  // the catalog's word for "take the spare room", GTK's is `expand`.
  #fill(box, component, orientation) {
    for (const child of this._surface.children(component)) {
      const widget = this.node(child);
      if (!widget) {
        continue;
      }
      box.append(widget);
      if (typeof child.weight === "number" && child.weight > 0) {
        widget.set_expand(true);
      }
      const align = this.#align(component.align);
      if (align !== null) {
        if (orientation === Gtk.Orientation.HORIZONTAL) {
          widget.set_valign(align);
        } else {
          widget.set_halign(align);
        }
      }
    }
  }

  #align(name) {
    if (name === "center") {
      return Gtk.Align.CENTER;
    }
    if (name === "end") {
      return Gtk.Align.END;
    }
    if (name === "start") {
      return Gtk.Align.START;
    }
    return null;
  }

  // A list scrolls **sideways only**: a scrolled window measured along an axis
  // whose other axis can scroll is handed no cross size.
  #list(component) {
    const horizontal = component.axis === "horizontal";
    const box = new Gtk.Box({
      orientation: horizontal
        ? Gtk.Orientation.HORIZONTAL
        : Gtk.Orientation.VERTICAL,
      spacing: 8,
    });
    this.#fill(box, component, box.get_orientation());
    if (!horizontal) {
      return box;
    }
    const scroll = new Gtk.ScrolledWindow({
      hscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
      vscrollbar_policy: Gtk.PolicyType.NEVER,
      propagate_natural_width: true,
    });
    scroll.set_child(box);
    return scroll;
  }

  // The card is the stream's own class, not a second card style, so a surface's
  // edges and the answer it sits in read alike.
  #card(component) {
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 8,
      css_classes: ["a2ui-card"],
    });
    const child = this.node(this._surface.child(component));
    if (child) {
      box.append(child);
    }
    return box;
  }

  // Tabs on a toggle group, not a tab bar: pages of a form, not a browser's.
  #tabs(component) {
    const stack = new Gtk.Stack({
      vhomogeneous: true,
      hhomogeneous: false,
      transition_type: Gtk.StackTransitionType.NONE,
    });
    const bar = new Gtk.Box({
      orientation: Gtk.Orientation.HORIZONTAL,
      spacing: 6,
      css_classes: ["a2ui-tabs"],
    });
    let leader = null;
    for (const tab of component.tabs || []) {
      const name = String((tab && tab.id) || (tab && tab.title) || "");
      const widget =
        tab && tab.child
          ? this.node(this._surface.components.get(tab.child))
          : null;
      if (!name || !widget) {
        continue;
      }
      const title = String(tab.title || name);
      stack.add_titled(widget, name, title);
      const toggle = new Gtk.ToggleButton({ label: title });
      if (leader) {
        toggle.set_group(leader);
      } else {
        leader = toggle;
        toggle.set_active(true);
      }
      toggle.connect("toggled", () => {
        if (toggle.get_active()) {
          stack.set_visible_child_name(name);
        }
      });
      bar.append(toggle);
    }
    if (!stack.get_visible_child()) {
      return null;
    }
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 8,
    });
    box.append(bar);
    box.append(stack);
    return box;
  }

  #divider(component) {
    return new Gtk.Separator({
      orientation:
        component.axis === "vertical"
          ? Gtk.Orientation.VERTICAL
          : Gtk.Orientation.HORIZONTAL,
    });
  }

  // The one label for anything the user reads or answers, a `CheckButton`'s own
  // label ellipsizes, so option text used to arrive truncated.
  label(text) {
    const label = new Gtk.Label({
      label: String(text),
      wrap: true,
      xalign: 0,
      yalign: 0,
    });
    A2Builder._wrapWidth(label, this._wrapChars);
    return label;
  }

  // A control's field box: its label above it, and the record reporting the
  // answer. An empty `label` draws none, the question is the `Text` above.
  field(component, control, input, read, answered) {
    const text = A2Values.text(this._surface.value(component, "label", ""));
    if (!text) {
      this.#record(component, input, read, answered);
      return control;
    }
    const box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 6,
      // The widgets' own room (a2ui/a2ui.css): the label keeps room from its
      // control, and the field from whatever stands below it.
      css_classes: ["a2ui-field"],
    });
    box.append(this.label(text));
    box.append(control);
    this.#record(component, input, read, answered);
    return box;
  }

  // Every control reports through the same members; the popup's OK waits on both
  // halves, something to give **and** the model's `checks` pass.
  #record(component, input, read, answered) {
    this.fields.push({
      id: component.id,
      component,
      input,
      read,
      answered: () => Boolean(answered()) && this._surface.checks(component),
    });
  }
}
