// Wordify's web test page: sizes the game and holds the cheat board, in the cheat page's own look
// (_CheatSystem/server.js). On a wide screen the game stands in a phone frame with the board beside it: the cheat page's
// groups on the left, the rest on the right. On a phone, or any narrow or touch screen, the game fills the screen and three
// taps on its top-left corner open the same board over it. Each button runs one of the game's cheat actions (WebStudio.cs,
// WebStudio.jslib); the game answers with what it did or why it did nothing. The page also keeps the computer's keyboard
// for the game: no browser shortcut types a letter, and no game key scrolls, goes back or opens the browser's find.
// Used by the template's index.html and by the password page (pack.mjs); both call WordifyStudio.setup, then attach.
(function () {
  "use strict";

  var MASTER = 1080 / 2340;
  var isTouch = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  var STORE = "wordify-studio-";
  var REPLY_SECONDS = 20;
  var DOCK_MIN = 250, DOCK_MAX = 360, GAP = 20;

  // Keys the game uses that the browser would also act on: scroll, go back, open its quick find.
  var GAME_KEYS = { Backspace: 1, Space: 1, Enter: 1, NumpadEnter: 1, Quote: 1, Slash: 1, ArrowUp: 1, ArrowDown: 1,
                    ArrowLeft: 1, ArrowRight: 1, PageUp: 1, PageDown: 1, Home: 1, End: 1 };

  // Keys a focused page control acts on itself.
  var PAGE_KEYS = { Enter: 1, " ": 1, Tab: 1 };

  var frame, stage, board, instance, state = { ready: false }, wasReady = false, nextId = 0, pending = {}, toastTimer = 0;
  var controls = [], checks = {}, statusLines = [], answerLines = [];
  var tip, tipFor = null, tipMode = null, pressingInfo = null;

  // ---- The layout -----------------------------------------------------------------------------------------------------

  // Beside the game: the frame's width when the screen is as tall as the window allows.
  function studioSizes(width, height) {
    var margin = Math.max(12, Math.round(height * 0.024));
    var bezel = Math.max(6, Math.round(height * 0.0105));
    var screenHeight = height - 2 * margin - 2 * bezel;
    var screenWidth = Math.floor(screenHeight * MASTER);
    var dock = Math.min(DOCK_MAX, Math.floor((width - screenWidth - 2 * bezel) / 2) - 2 * GAP);
    return { margin: margin, bezel: bezel, screenWidth: screenWidth, screenHeight: screenHeight, dock: dock };
  }

  function isStudio() {
    var width = window.innerWidth;
    return !(isTouch && width < 1000) && studioSizes(width, window.innerHeight).dock >= DOCK_MIN;
  }

  function fit() {
    var width = window.innerWidth, height = window.innerHeight;
    var studio = isStudio();
    document.body.classList.toggle("studio", studio);
    if (studio) {
      var size = studioSizes(width, height);
      var screenRadius = Math.round(Math.min(40, size.screenWidth * 0.085));
      frame.style.top = size.margin + "px";
      frame.style.width = size.screenWidth + 2 * size.bezel + "px";
      frame.style.height = size.screenHeight + 2 * size.bezel + "px";
      frame.style.setProperty("--bezel", size.bezel + "px");
      frame.style.setProperty("--screen-radius", screenRadius + "px");
      frame.style.setProperty("--frame-radius", screenRadius + size.bezel + "px");
      stage.style.width = size.screenWidth + "px";
      stage.style.height = size.screenHeight + "px";
      stage.style.setProperty("--stage-width", size.screenWidth + "px");
      document.body.style.setProperty("--dock-width", size.dock + "px");
      setOverlay(false);
    } else {
      frame.removeAttribute("style");
      // The widest the game may be for its height: a phone's own shape up to 3:4 (touch screens), else the master 1080 x 2340.
      var columnWidth = Math.min(width, Math.floor(height * (isTouch ? 3 / 4 : MASTER)));
      stage.style.width = columnWidth + "px";
      stage.style.height = height + "px";
      stage.style.setProperty("--stage-width", columnWidth + "px");
    }
  }

  // The board over the game (a phone, a narrow window): opened by the game's three taps, closed by Close.
  function setOverlay(isOpen) {
    if (!isOpen) hideTip();
    document.body.classList.toggle("board-open", isOpen && !document.body.classList.contains("studio"));
  }

  // The game's three taps on its top-left corner. Beside the game the board is already there: both sides open.
  function openBoard() {
    if (document.body.classList.contains("studio")) {
      Array.prototype.forEach.call(board.querySelectorAll(".studio-dock"), function (dock) { setDockOpen(dock, true); });
      return;
    }

    setOverlay(true);
    board.scrollTop = 0;
  }

  // ---- Talking to the game ------------------------------------------------------------------------------------------

  function send(cmd, value, button) {
    if (!instance || !state.ready) {
      answer(wasReady ? "A screen is opening: try again in a moment" : "The game is still loading", true);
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
    answer(text, isRefused);
  }

  function receive(text) {
    var message;
    try { message = JSON.parse(text); } catch (e) { return; }
    if (message.type === "reply") {
      settle(message.id, message.text, message.refused);
    } else if (message.type === "state") {
      state = message;
      showState();
    } else if (message.type === "open_board") {
      openBoard();
    }
  }

  // What the game said: under the status line, and in a toast over the game.
  function answer(text, isRefused) {
    answerLines.forEach(function (line) {
      line.textContent = (isRefused ? "Not done: " : "") + text;
      line.classList.toggle("refused", !!isRefused);
    });
    var box = document.getElementById("studio-toast");
    if (!box) return;
    box.textContent = text;
    box.classList.toggle("refused", !!isRefused);
    box.classList.add("shown");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { box.classList.remove("shown"); }, isRefused ? 3200 : 2400);
  }

  function showState() {
    statusLines.forEach(function (line) {
      var parts = [];
      if (state.ready) {
        parts.push(["Status", "live"], ["Screen", state.screen], ["Level", String(state.level)],
          ["Coins", Number(state.coins).toLocaleString("en-US")], ["Lives", String(state.lives)]);
        if (state.storeAge) parts.push(["Store age", state.storeAge]);
      } else {
        parts.push(["Status", wasReady ? "a screen is opening" : instance ? "loading" : "waiting for the game"]);
      }

      line.replaceChildren.apply(line, parts.map(function (part) {
        var item = element("span", "", part[0] + ": ");
        item.appendChild(element("b", "", part[1]));
        return item;
      }));
    });

    wasReady = wasReady || state.ready;
    controls.forEach(function (control) { control.disabled = !state.ready; });
    Object.keys(checks).forEach(function (key) {
      checks[key].disabled = !state.ready;
      // Between screens the game says only that it is busy: the box keeps what it last said.
      if (state.ready) checks[key].checked = !!state[key];
    });
  }

  // ---- The board's parts, as the cheat page draws them --------------------------------------------------------------

  function element(tag, className, text) {
    var made = document.createElement(tag);
    if (className) made.className = className;
    if (text !== undefined) made.textContent = text;
    return made;
  }

  // A teal card: its name, and a "!" at its right that tells what it does.
  function cheat(title, line, cmd, value, className) {
    var made = element("button", "primary cheat-button" + (className ? " " + className : ""));
    made.type = "button";
    made.disabled = true;
    made.appendChild(element("strong", "", title));
    made.addEventListener("click", function () {
      send(cmd, typeof value === "function" ? value() : value, made);
    });
    controls.push(made);
    return card(made, title, line);
  }

  // The card around a control: the control, and beside it (never inside: a disabled button takes no taps, and a button
  // may not hold another) the "!" that shows the description. No description, no "!".
  function card(control, title, line) {
    var made = element("div", "cheat-card");
    made.appendChild(control);
    if (line) {
      made.classList.add("has-info");
      made.appendChild(info(title, line));
    }
    return made;
  }

  // ---- The "!" and its bubble ---------------------------------------------------------------------------------------

  // Hover or keyboard focus shows the bubble while it lasts; a tap or click keeps it until a tap elsewhere, a second tap,
  // Escape or a scroll. The "!" never presses its card: it is a button of its own, always enabled.
  function info(title, line) {
    var made = element("button", "info", "!");
    made.type = "button";
    made.setAttribute("aria-label", "About " + title);
    made.dataset.tip = line;
    made.addEventListener("pointerenter", function (event) {
      if (event.pointerType === "mouse" && tipFor !== made) showTip(made, "hover");
    });
    made.addEventListener("pointerleave", function (event) {
      if (event.pointerType === "mouse" && tipFor === made && tipMode === "hover") hideTip();
    });
    made.addEventListener("pointerdown", function () { pressingInfo = made; });
    // Cleared once the press is over: after its click, or with none (dragged off, cancelled).
    ["pointerup", "pointercancel"].forEach(function (type) {
      made.addEventListener(type, function () { setTimeout(function () { if (pressingInfo === made) pressingInfo = null; }, 0); });
    });
    // A tap focuses it too (on some browsers): only a focus from the keyboard shows the bubble by itself.
    made.addEventListener("focus", function () {
      if (pressingInfo !== made && tipFor !== made) showTip(made, "focus");
    });
    made.addEventListener("blur", function () {
      if (tipFor === made && tipMode === "focus") hideTip();
    });
    made.addEventListener("click", function () {
      pressingInfo = null;
      if (tipFor === made && tipMode === "pinned") hideTip();
      else showTip(made, "pinned");
    });
    return made;
  }

  function showTip(button, mode) {
    if (tipFor && tipFor !== button) tipFor.removeAttribute("aria-describedby");
    tipFor = button;
    tipMode = mode;
    tip.textContent = button.dataset.tip;
    tip.classList.add("shown");
    button.setAttribute("aria-describedby", tip.id);
    placeTip();
  }

  function hideTip() {
    if (!tipFor) return;
    tipFor.removeAttribute("aria-describedby");
    tipFor = null;
    tipMode = null;
    tip.classList.remove("shown");
  }

  // Under the "!", or over it when the window has no room below; always inside the window, whatever the panel's scroll.
  function placeTip() {
    var margin = 8, gap = 8;
    var at = tipFor.getBoundingClientRect();
    tip.style.left = "0px";
    tip.style.top = "0px";
    var width = tip.offsetWidth, height = tip.offsetHeight;
    var left = Math.min(Math.max(margin, at.left + at.width / 2 - width / 2), window.innerWidth - width - margin);
    var top = at.bottom + gap;
    if (top + height > window.innerHeight - margin) top = Math.max(margin, at.top - gap - height);
    tip.style.left = Math.max(margin, left) + "px";
    tip.style.top = top + "px";
  }

  // A tap anywhere but on the "!" whose bubble is open closes it (and goes on to do what it does).
  function onPressAnywhere(event) {
    if (tipFor && tipFor !== event.target) hideTip();
  }

  function cheatGrid(items) {
    var made = element("div", "cheat-grid");
    items.forEach(function (item) { made.appendChild(item); });
    return made;
  }

  function group(parent, title, note, children) {
    parent.appendChild(element("h2", "", title));
    if (note) parent.appendChild(element("p", "muted", note));
    children.forEach(function (child) { parent.appendChild(child); });
  }

  // A tick-box row that shows the game's own state (state[key]) and asks for the other; its "!" is outside the label, so
  // it never ticks the box.
  function checkRow(title, line, key, cmd) {
    var row = element("label", "toggle-row");
    var text = element("span");
    text.appendChild(element("strong", "", title));
    var box = element("input");
    box.type = "checkbox";
    box.disabled = true;
    box.addEventListener("change", function () {
      var wanted = box.checked;
      box.checked = !wanted;  // until the game says so
      send(cmd, wanted, null);
    });
    checks[key] = box;
    row.appendChild(text);
    row.appendChild(box);
    return card(row, title, line);
  }

  // An in-page question for what cannot be undone (no alert or confirm): the first button only asks; Reset sends.
  function confirmed(title, line, question, cmd, className) {
    var holder = element("div", "studio-ask");
    var ask = element("button", (className || "primary") + " cheat-button");
    ask.type = "button";
    ask.disabled = true;
    ask.appendChild(element("strong", "", title));
    controls.push(ask);
    var box = element("div", "studio-confirm");
    box.appendChild(element("p", "", question));
    var cancel = element("button", "", "Cancel");
    cancel.type = "button";
    var yes = element("button", "danger", "Reset");
    yes.type = "button";
    yes.disabled = true;
    controls.push(yes);
    var row = element("div", "confirm-row");
    row.appendChild(cancel);
    row.appendChild(yes);
    box.appendChild(row);
    ask.addEventListener("click", function () { box.classList.add("shown"); });
    cancel.addEventListener("click", function () { box.classList.remove("shown"); });
    yes.addEventListener("click", function () { box.classList.remove("shown"); send(cmd, undefined, ask); });
    holder.appendChild(card(ask, title, line));
    holder.appendChild(box);
    return holder;
  }

  function status(parent) {
    var line = element("div", "status");
    var said = element("p", "muted answer");
    statusLines.push(line);
    answerLines.push(said);
    parent.appendChild(line);
    parent.appendChild(said);
  }

  // One side of the board: a title bar that folds it (remembered), and its panel, which scrolls on a short screen.
  function dock(side, title, build) {
    var made = element("aside", "studio-dock " + side);
    made.dataset.key = STORE + side;
    var head = element("button", "studio-toggle");
    head.type = "button";
    head.appendChild(element("span", "", title));
    head.appendChild(element("span", "chevron", "›"));
    var panel = element("div", "panel detail");
    build(panel);
    made.appendChild(head);
    made.appendChild(panel);
    var remembered = read(made.dataset.key);
    made.classList.toggle("open", remembered ? remembered === "open" : true);
    head.addEventListener("click", function () { setDockOpen(made, !made.classList.contains("open")); });
    return made;
  }

  function setDockOpen(dockElement, isOpen) {
    if (!isOpen && tipFor && dockElement.contains(tipFor)) hideTip();
    dockElement.classList.toggle("open", isOpen);
    write(dockElement.dataset.key, isOpen ? "open" : "closed");
  }

  function read(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }

  function write(key, value) {
    try { window.localStorage.setItem(key, value); } catch (e) { /* no storage: it just isn't remembered */ }
  }

  // ---- The two sides ------------------------------------------------------------------------------------------------

  // The cheat page's own groups, in its order and with its names.
  function buildCheatPage(panel) {
    status(panel);

    group(panel, "Boosters", null, [cheatGrid([
      cheat("+1 Reveal Letter", "Reveal one hidden letter", "booster", "RevealOneLetter"),
      cheat("+1 Undo Round", "Add one undo booster", "booster", "UndoOneRound"),
      cheat("+1 Word Suggest", "Add one word suggest booster", "booster", "WordSuggest"),
      cheat("+1 Force Enter", "Add one force enter booster", "booster", "ForceEnter"),
      cheat("+1 Eraser", "Pre-level booster (Level Start)", "booster", "RevealTwoGrayConsonants"),
      cheat("+1 Magnifier", "Pre-level booster (Level Start)", "booster", "RevealOneGrayVowel"),
      cheat("+1 Draft", "Pre-level booster (Level Start)", "booster", "ExtraRow"),
    ])]);

    group(panel, "Level Goal", null, [
      checkRow("Show current level goal", "Draw the guessing word in the game top-right screen", "answer", "show_answer"),
    ]);

    var level = element("input");
    level.type = "number";
    level.min = "1";
    level.step = "1";
    level.max = "9999";
    level.value = "1";
    level.id = "levelInput";
    level.disabled = true;
    controls.push(level);
    var go = element("button", "primary", "Go to level");
    go.type = "submit";
    go.disabled = true;
    controls.push(go);
    var field = element("label", "field");
    field.appendChild(element("span", "", "Target level"));
    field.appendChild(level);
    // A form, so Enter in the field sends it too: the field's keys never reach a listener of its own (see onKey).
    var control = element("form", "level-control");
    control.noValidate = true;
    control.addEventListener("submit", function (event) {
      event.preventDefault();
      send("go_to_level", Math.max(1, parseInt(level.value, 10) || 1), go);
    });
    control.appendChild(field);
    control.appendChild(go);
    group(panel, "Player Data", null, [
      control,
      confirmed("Reset all player data", "Clear saved profile data and restart from default values",
        "Erase this browser's progress and start as a new player?", "reset", "danger"),
    ]);

    group(panel, "Booster Tutorials", "In a level: its unlock level, the tutorial again.", [cheatGrid([
      cheat("Magic Wand tutorial", "Go to its unlock level, replay", "tutorial", "RevealOneLetter"),
      cheat("Hourglass tutorial", "Go to its unlock level, replay", "tutorial", "UndoOneRound"),
      cheat("Hint tutorial", "Go to its unlock level, replay", "tutorial", "WordSuggest"),
      cheat("Magic Tile tutorial", "Go to its unlock level, replay", "tutorial", "ForceEnter"),
    ])]);
  }

  function trackEvent(id, unit, lastStep) {
    return cheatGrid([
      cheat("Start event now", "A window from now, whatever the day; the other one ends first", "track_start", id),
      cheat("End event now", "The window ends; Home shows the end toast", "track_end", id),
      cheat("Step 4 (DOUBLE)", "Grants steps 1 to 4: the 15m DOUBLE timer starts", "track_step", { event: id, step: 4 }),
      cheat("Step " + lastStep, "One step from the finale", "track_step", { event: id, step: lastStep }),
      cheat("0 " + unit, "The count back to 0 (prizes kept)", "track_count", { event: id, count: 0 }),
      cheat("Replay intro", "Home's callout again", "track_intro", id),
      cheat("Replay prize moment", "The last win's prize moment again on Home; grants nothing", "track_prize", id),
    ]);
  }

  // Everything else: the old panels' buttons and the cheat page's other groups.
  function buildMore(panel) {
    group(panel, "Presets", "One tap: Home, then a few actions in a row.", [cheatGrid([
      confirmed("New player", "A new save: level 1, the age question again",
        "Erase this browser's progress and start as a new player?", "preset_new_player"),
      cheat("Level 39, Dusty Attic open", "The puzzles' level, the attic open", "preset_attic_39"),
      cheat("Level 66, Night Owls on chapter 6", "One win from the finale", "preset_owls_66"),
      cheat("Library Card, later card", "From level 9: the card after this one", "preset_card_later"),
    ])]);

    group(panel, "Store age", "Kept for the next launches and through New player.", [cheatGrid([
      cheat("Real store", "No made-up answer: on the web nobody is asked", "store_age", "Real store"),
      cheat("No law here", "The store shares nothing: the game as anywhere else", "store_age", "No law here"),
      cheat("Not verified", "A law applies, but the store does not know the age", "store_age", "Not verified"),
      cheat("Under 13", "Younger than 16: no analytics and, in the apps, no ads or forms", "store_age", "Under 13"),
      cheat("13-15", "Younger than 16: no analytics and, in the apps, no ads or forms", "store_age", "13-15"),
      cheat("16-17", "Over our line: nothing changes", "store_age", "16-17"),
      cheat("18+", "Over our line: nothing changes", "store_age", "18+"),
      cheat("Offline", "Try again, asked every 30 seconds", "store_age", "Offline"),
      cheat("13-15, 8 s late", "Answers while the ads still wait", "store_age", "13-15, 8 seconds late"),
      cheat("13-15, 25 s late", "Answers after the ads have started", "store_age", "13-15, 25 seconds late"),
    ])]);

    group(panel, "Coins", null, [cheatGrid([
      cheat("+5,000 Coins", "Add 5,000 to the balance", "coins"),
      cheat("0 Coins", "Empty the balance (never below 0)", "coins_zero"),
    ])]);

    group(panel, "Lives", null, [cheatGrid([
      cheat("0 Lives", "Play and TRY A NEW WORD open the out-of-lives popup", "lives_set", 0),
      cheat("1 Life", "The next lost word uses the last life", "lives_set", 1),
      cheat("Full Lives", "5 lives, no timer", "lives_set", 5),
      cheat("Skip Life Timer", "The next life comes now", "lives_skip"),
      cheat("Unlimited 2 min", "Lost words cost nothing for 2 minutes", "lives_unlimited", 2),
      cheat("Unlimited 1 h", "Lost words cost nothing for an hour", "lives_unlimited", 60),
      cheat("Unlimited Off", "End the unlimited-lives window", "lives_unlimited", 0),
    ])]);

    group(panel, "Win Streak", null, [cheatGrid([
      cheat("Streak 0", "No free boosters on the next word", "streak", 0),
      cheat("Streak 1", "Tier 1: free Eraser", "streak", 1),
      cheat("Streak 2", "Tier 2: + Magnifier", "streak", 2),
      cheat("Streak 3", "Tier 3: + Draft", "streak", 3),
    ])]);

    group(panel, "Unlimited boosters", null, [cheatGrid([
      cheat("Unlimited boosters 10 min", "Eraser, Magnifier and Draft armed free on Level Start", "unlimited_boosters", 10),
      cheat("Unlimited boosters Off", "Back to the owned counts", "unlimited_boosters", 0),
    ])]);

    group(panel, "Library Card", "Home only, from level 9.", [cheatGrid([
      cheat("Next day", "The card's own next day", "card_next_day"),
      cheat("2 wins", "Today's two wins done", "card_two_wins"),
      cheat("Fresh", "A new player's card, today", "card_fresh"),
      cheat("Later card", "The card after this one, fresh", "card_later"),
    ])]);

    group(panel, "Weekday puzzles", "Home only, from level 39.", [cheatGrid([
      cheat("Dusty Attic now", "Its window from now", "attic_now"),
      cheat("Secret Door now", "Its window from now", "door_now"),
      cheat("Finish puzzle: next one", "This one done, the next one opens", "puzzle_next"),
      cheat("More dusters / tickets", "30 to spend in the open one", "more"),
    ])]);

    group(panel, "Night Owls", "Home only, from level 66.", [cheatGrid([
      cheat("Night Owls now", "Its window from now", "owls_now"),
      cheat("Owls: next chapter", "One more chapter read", "owls_next"),
      cheat("Owls: nod off", "The run ends, as a loss ends it", "owls_nod_off"),
    ])]);

    group(panel, "Green Pages", "Home only, from level 28.", [trackEvent("green_pages", "greens", 24)]);
    group(panel, "Sunny Shelf", "Home only, from level 28.", [trackEvent("sunny_shelf", "yellows", 19)]);

    group(panel, "Quick levels", "Level 39 and 66 only go up; the others any way, a new player there.", [cheatGrid([
      cheat("Level 39", "The weekday puzzles' level", "level_39"),
      cheat("Level 66", "Night Owls' level", "level_66"),
      cheat("Hard (45)", "Go to a HARD level", "go_to_level", 45),
      cheat("Super Hard (69)", "Go to a SUPER HARD level", "go_to_level", 69),
      cheat("Echo (21)", "Go to the first Echo level", "go_to_level", 21),
      cheat("Colour Wall (81)", "Go to the first wall level", "go_to_level", 81),
    ])]);

    group(panel, "Home", null, [cheatGrid([cheat("Home", "Leave the level, as Leave level does", "home")])]);

    group(panel, "Sound", null, [checkRow("Sound", "Music and sound effects", "sound", "sound")]);
  }

  // ---- The keyboard -------------------------------------------------------------------------------------------------

  // Before the game hears a key (this listener comes first, so a key it stops goes no further): a field on the page (the
  // board's level, the password page's password) keeps its keys, and its form's Enter; a browser shortcut (Cmd, Ctrl,
  // Alt) is the browser's alone, so it never types a letter; a game key does nothing else in the browser. A key's release
  // always reaches the game: a letter held as Ctrl goes down, or as a field takes focus, must not stay pressed there.
  function onKey(event) {
    if (event.type === "keyup") return;

    // Escape closes an open bubble, and only that; with none open it is the game's Back. Its auto-repeat while held is
    // swallowed too, so holding it to close a bubble never goes on to press Back.
    if (event.key === "Escape" && (tipFor || event.repeat)) {
      if (event.type === "keydown") hideTip();
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }

    if (isTextField(event.target)) {
      event.stopImmediatePropagation();
      return;
    }

    if (event.metaKey || event.ctrlKey || event.altKey) {
      if (event.key !== "Meta" && event.key !== "Control" && event.key !== "Alt") event.stopImmediatePropagation();
      return;
    }

    // A button, tick box or link of the page in focus (the lock page's PLAY, Remember on this device, a "!") takes its
    // Enter, Space and Tab as usual, and the game never hears them: Enter on Go is not also the game's Enter, and the game
    // (which cancels Tab) cannot stop Tab moving on.
    if (isPageControl(event.target) && PAGE_KEYS[event.key]) {
      event.stopImmediatePropagation();
      return;
    }

    if ((GAME_KEYS[event.code] || GAME_KEYS[event.key]) && !isPageControl(event.target)) event.preventDefault();
  }

  function isTextField(target) {
    return !!target && (target.isContentEditable || target.tagName === "TEXTAREA" || target.tagName === "SELECT"
      || target.tagName === "INPUT" && target.type !== "checkbox" && target.type !== "radio" && target.type !== "button"
        && target.type !== "submit" && target.type !== "reset");
  }

  function isPageControl(target) {
    return !!target && target !== document.body && target.tagName !== "CANVAS"
      && (/^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(target.tagName) || target.isContentEditable);
  }

  // After a tap on the board, its keys go back to the game: a focused button would take Space and Enter.
  function giveKeysBack(event) {
    if (isTextField(event.target)) return;
    var focused = document.activeElement;
    if (focused && focused !== document.body && board.contains(focused)) focused.blur();
    var canvas = stage && stage.querySelector("canvas");
    if (canvas) canvas.focus({ preventScroll: true });
  }

  // The page loses focus with a key held: the game lets it go (the key's release never comes).
  function releaseKeys() {
    if (instance) {
      try { instance.SendMessage("WebStudio", "ReleaseKeys"); } catch (e) { /* not started yet */ }
    }
  }

  window.wordifyStudio = { receive: receive };

  window.WordifyStudio = {
    // frame holds stage; stage holds the canvas and the page's own covers.
    setup: function (frameElement, stageElement) {
      frame = frameElement;
      stage = stageElement;
      board = element("div", "studio-board");
      var close = element("button", "board-close", "Close");
      close.type = "button";
      close.addEventListener("click", function () { setOverlay(false); });
      board.appendChild(close);
      board.appendChild(dock("left", "Cheats", buildCheatPage));
      board.appendChild(dock("right", "More cheats", buildMore));
      // Taps on the board never press the game under it: the game hears a press, mouse or touch, only on its canvas. Its
      // release it hears on the whole window, so that one passes, and a press begun in the game always ends.
      board.addEventListener("click", giveKeysBack);
      document.body.appendChild(board);

      // The "!" bubble: one for the board, over everything, taking no taps.
      tip = element("div", "studio-tip");
      tip.id = "studio-tip";
      tip.setAttribute("role", "tooltip");
      document.body.appendChild(tip);
      window.addEventListener("pointerdown", onPressAnywhere, true);
      window.addEventListener("scroll", hideTip, true);
      window.addEventListener("resize", hideTip);

      var toastBox = element("div");
      toastBox.id = "studio-toast";
      toastBox.setAttribute("role", "status");
      document.body.appendChild(toastBox);

      ["keydown", "keypress", "keyup"].forEach(function (type) { window.addEventListener(type, onKey, true); });
      window.addEventListener("blur", releaseKeys);
      document.addEventListener("visibilitychange", function () { if (document.hidden) releaseKeys(); });

      showState();
      window.addEventListener("resize", fit);
      fit();
    },

    // The game has started: its answers can come.
    attach: function (unityInstance) {
      instance = unityInstance;
      showState();
    },
  };
})();
