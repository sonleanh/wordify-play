// Wordify's web test page: sizes the game, and on a wide screen shows the studio, a phone frame with a Controls panel
// (left) and a Lab panel (right) whose buttons run the game's cheat actions. The game answers each one (WebStudio.cs,
// WebStudio.jslib) with what it did or why it did nothing, shown in a toast. Phones get only the game, filling the screen.
// Used by the template's index.html and by the password page (pack.mjs); both call WordifyStudio.setup, then attach.
(function () {
  "use strict";

  var MASTER = 1080 / 2340;
  var isTouch = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  var STORE = "wordify-studio-";
  var REPLY_SECONDS = 20;

  // The tutorials the cheat server can replay (its boosterType names).
  var TUTORIALS = [
    ["RevealOneLetter", "Magic Wand"],
    ["UndoOneRound", "Hourglass"],
    ["WordSuggest", "Hint"],
    ["ForceEnter", "Magic Tile"],
  ];

  var frame, stage, instance, state = { ready: false }, wasReady = false, nextId = 0, pending = {}, controls = [], toastTimer = 0;
  var switches = {};

  function isStudio() {
    var width = window.innerWidth;
    return width >= 760 && !(isTouch && width < 1000);
  }

  function fit() {
    var width = window.innerWidth, height = window.innerHeight;
    var studio = isStudio();
    document.body.classList.toggle("studio", studio);
    if (studio) {
      var margin = Math.max(12, Math.round(height * 0.024));
      var bezel = Math.max(6, Math.round(height * 0.0105));
      var screenHeight = height - 2 * margin - 2 * bezel;
      var screenWidth = Math.floor(screenHeight * MASTER);
      var screenRadius = Math.round(Math.min(40, screenWidth * 0.085));
      frame.style.top = margin + "px";
      frame.style.width = screenWidth + 2 * bezel + "px";
      frame.style.height = screenHeight + 2 * bezel + "px";
      frame.style.setProperty("--bezel", bezel + "px");
      frame.style.setProperty("--screen-radius", screenRadius + "px");
      frame.style.setProperty("--frame-radius", screenRadius + bezel + "px");
      stage.style.width = screenWidth + "px";
      stage.style.height = screenHeight + "px";
      stage.style.setProperty("--stage-width", screenWidth + "px");
    } else {
      frame.removeAttribute("style");
      // The widest the game may be for its height: a phone's own shape up to 3:4 (touch screens), else the master 1080 x 2340.
      var columnWidth = Math.min(width, Math.floor(height * (isTouch ? 3 / 4 : MASTER)));
      stage.style.width = columnWidth + "px";
      stage.style.height = height + "px";
      stage.style.setProperty("--stage-width", columnWidth + "px");
    }
  }

  // ---- Talking to the game ------------------------------------------------------------------------------------------

  function send(cmd, value, button) {
    if (!instance || !state.ready) {
      toast("The game is still loading", true);
      return;
    }

    var id = ++nextId;
    pending[id] = {
      button: button,
      timer: setTimeout(function () { settle(id, "No answer from the game", true); }, REPLY_SECONDS * 1000),
    };
    if (button) button.classList.add("busy");
    var command = { id: id, cmd: cmd };
    if (value !== undefined) command.value = value;
    instance.SendMessage("WebStudio", "Run", JSON.stringify(command));
  }

  function settle(id, text, isRefused) {
    var waiting = pending[id];
    if (!waiting) return;
    delete pending[id];
    clearTimeout(waiting.timer);
    if (waiting.button) waiting.button.classList.remove("busy");
    toast(text, isRefused);
  }

  function receive(text) {
    var message;
    try { message = JSON.parse(text); } catch (e) { return; }
    if (message.type === "reply") {
      settle(message.id, message.text, message.refused);
    } else if (message.type === "state") {
      state = message;
      showState();
    }
  }

  function toast(text, isRefused) {
    var box = document.getElementById("studio-toast");
    if (!box) return;
    box.textContent = text;
    box.classList.toggle("refused", !!isRefused);
    box.classList.add("shown");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { box.classList.remove("shown"); }, isRefused ? 3200 : 2400);
  }

  function showState() {
    var line = document.getElementById("studio-state");
    if (line) {
      if (state.ready) {
        line.replaceChildren(element("b", "", String(state.screen)), document.createTextNode(
          " · level " + state.level + " · " + Number(state.coins).toLocaleString("en-US")
          + " coins · " + state.lives + (state.lives === 1 ? " life" : " lives")));
      } else {
        line.textContent = wasReady ? "A screen is opening…" : "Waiting for the game…";
      }
    }

    wasReady = wasReady || state.ready;

    controls.forEach(function (control) { control.disabled = !state.ready; });
    Object.keys(switches).forEach(function (key) {
      var item = switches[key];
      item.classList.toggle("disabled", !state.ready);
      // Between screens the game says only that it is busy: the switch keeps what it last said.
      if (state.ready) item.classList.toggle("on", !!state[key]);
    });
  }


  // ---- The panels ---------------------------------------------------------------------------------------------------

  function element(tag, className, text) {
    var made = document.createElement(tag);
    if (className) made.className = className;
    if (text !== undefined) made.textContent = text;
    return made;
  }

  function button(label, cmd, value, className) {
    var made = element("button", className || "", label);
    made.type = "button";
    made.disabled = true;
    made.addEventListener("click", function () {
      send(cmd, typeof value === "function" ? value() : value, made);
    });
    controls.push(made);
    return made;
  }

  function grid(columns, items) {
    var made = element("div", "studio-grid" + (columns === 3 ? " three" : columns === 1 ? " one" : ""));
    items.forEach(function (item) { made.appendChild(item); });
    return made;
  }

  function section(title, note, children) {
    var made = element("div", "studio-section");
    made.appendChild(element("div", "studio-legend", title));
    if (note) made.appendChild(element("div", "studio-note", note));
    children.forEach(function (child) { made.appendChild(child); });
    return made;
  }

  // A switch shows the game's own state (state[key]) and asks for the other.
  function toggle(label, key, cmd) {
    var made = element("div", "studio-switch disabled");
    made.appendChild(element("span", "", label));
    made.appendChild(element("span", "knob"));
    made.addEventListener("click", function () {
      if (!state.ready) return;
      send(cmd, !state[key], null);
    });
    switches[key] = made;
    return made;
  }

  // Keys typed in the page's own fields stay there: the game listens to the whole page.
  function keepKeys(field) {
    ["keydown", "keypress", "keyup"].forEach(function (type) {
      field.addEventListener(type, function (event) { event.stopPropagation(); });
    });
  }

  // An in-page question for what cannot be undone (the page may not use alert or confirm).
  function confirmed(label, question, cmd, className) {
    var holder = element("div", "studio-ask");
    // The first button only asks; Reset sends.
    var ask = element("button", className || "", label);
    ask.type = "button";
    ask.disabled = true;
    controls.push(ask);
    var box = element("div", "studio-confirm");
    box.appendChild(element("p", "", question));
    var cancel = element("button", "", "Cancel");
    cancel.type = "button";
    var yes = button("Reset", cmd, undefined, "danger");
    box.appendChild(grid(2, [cancel, yes]));
    ask.addEventListener("click", function () { box.classList.add("shown"); });
    cancel.addEventListener("click", function () { box.classList.remove("shown"); });
    yes.addEventListener("click", function () { box.classList.remove("shown"); });
    holder.appendChild(ask);
    holder.appendChild(box);
    return holder;
  }

  function dock(side, title, build) {
    var key = STORE + side;
    var made = element("aside", "studio-dock " + side);
    var head = element("button", "studio-toggle");
    head.type = "button";
    head.appendChild(element("span", "", title));
    head.appendChild(element("span", "chevron", "›"));

    var panel = element("div", "studio-panel");
    build(panel);
    made.appendChild(head);
    made.appendChild(panel);

    var remembered = read(key);
    made.classList.toggle("open", remembered ? remembered === "open" : window.innerWidth >= 1100);
    head.addEventListener("click", function () {
      var isOpen = !made.classList.contains("open");
      made.classList.toggle("open", isOpen);
      write(key, isOpen ? "open" : "closed");
    });
    document.body.appendChild(made);
  }

  function read(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }

  function write(key, value) {
    try { window.localStorage.setItem(key, value); } catch (e) { /* no storage: it just isn't remembered */ }
  }

  function buildControls(panel) {
    var stateLine = element("div", "studio-state");
    stateLine.id = "studio-state";
    panel.appendChild(stateLine);

    panel.appendChild(section("Jump to", null, [
      grid(3, [button("Home", "home"), button("Level 39", "level_39"), button("Level 66", "level_66")]),
    ]));

    var level = element("input");
    level.type = "number";
    level.min = "1";
    level.max = "9999";
    level.placeholder = "Level";
    level.disabled = true;
    keepKeys(level);
    controls.push(level);
    var go = button("Go to level", "go_to_level", function () { return Math.max(1, parseInt(level.value, 10) || 1); });
    go.style.flex = "1";
    level.addEventListener("keydown", function (event) { if (event.key === "Enter") go.click(); });
    var row = element("div", "studio-row");
    row.appendChild(level);
    row.appendChild(go);
    panel.appendChild(section("Go to level", "Any level, up or down: a new player there.", [row]));

    panel.appendChild(section("Switches", null, [
      grid(1, [toggle("Show answer (in a level)", "answer", "show_answer"), toggle("Sound", "sound", "sound")]),
    ]));

    panel.appendChild(section("Give", null, [grid(2, [button("+5,000 coins", "coins"), button("Refill lives", "lives")])]));

    var tutorial = element("select");
    TUTORIALS.forEach(function (pair) {
      var option = element("option", "", pair[1]);
      option.value = pair[0];
      tutorial.appendChild(option);
    });
    tutorial.disabled = true;
    controls.push(tutorial);
    var tutorialRow = element("div", "studio-row");
    tutorialRow.appendChild(tutorial);
    tutorialRow.appendChild(button("Replay", "tutorial", function () { return tutorial.value; }));
    panel.appendChild(section("Booster tutorial", "In a level: its unlock level, the tutorial again.", [tutorialRow]));

    panel.appendChild(section("Save", null, [
      confirmed("Reset save (new player)", "Erase this browser's progress and start as a new player?", "reset", "danger"),
    ]));
  }

  function buildLab(panel) {
    panel.appendChild(section("Events", "Home only. The puzzles from level 39, Night Owls from 66, Green Pages from 28.", [
      grid(2, [
        button("Dusty Attic now", "attic_now"),
        button("Secret Door now", "door_now"),
        button("Finish puzzle: next one", "puzzle_next"),
        button("More dusters / tickets", "more"),
        button("Night Owls now", "owls_now"),
        button("Owls: next chapter", "owls_next"),
        button("Owls: nod off", "owls_nod_off"),
        element("span"),
        button("Green Pages start", "green_start"),
        button("Green Pages end", "green_end"),
      ]),
    ]));

    panel.appendChild(section("Library Card", "Home only, from level 9.", [
      grid(2, [
        button("Next day", "card_next_day"),
        button("2 wins", "card_two_wins"),
        button("Fresh", "card_fresh"),
        button("Later card", "card_later"),
      ]),
    ]));

    panel.appendChild(section("Presets", "One tap: Home, then a few actions in a row.", [
      grid(1, [
        confirmed("New player", "Erase this browser's progress and start as a new player?", "preset_new_player", "preset"),
        button("Level 39, Dusty Attic open", "preset_attic_39", undefined, "preset"),
        button("Level 66, Night Owls on chapter 6", "preset_owls_66", undefined, "preset"),
        button("Library Card, later card", "preset_card_later", undefined, "preset"),
      ]),
    ]));
  }

  window.wordifyStudio = { receive: receive };

  window.WordifyStudio = {
    // frame holds stage; stage holds the canvas and the page's own covers.
    setup: function (frameElement, stageElement) {
      frame = frameElement;
      stage = stageElement;
      dock("left", "Controls", buildControls);
      dock("right", "Lab", buildLab);
      var toastBox = element("div");
      toastBox.id = "studio-toast";
      toastBox.setAttribute("role", "status");
      document.body.appendChild(toastBox);
      showState();
      window.addEventListener("resize", fit);
      fit();
    },

    // The game has started: its answers can come.
    attach: function (unityInstance) {
      instance = unityInstance;
    },
  };
})();
