// Wordify's web test page: sizes the game and holds the cheat board, in the cheat page's own look
// (_CheatSystem/server.js). On a wide screen the game stands in a phone frame with the board beside it: the cheat page's
// groups on the left, the rest on the right. On a phone, or any narrow or touch screen, the game fills the screen and three
// taps on its top-left corner open the same board over it. Each button runs one of the game's cheat actions (WebStudio.cs,
// WebStudio.jslib); the game answers with what it did or why it did nothing. The page also keeps the computer's keyboard
// for the game: no browser shortcut types a letter, and no game key scrolls, goes back or opens the browser's find.
// Used by the template's index.html and by the password page (pack.mjs); both call WordifyStudio.setup, then attach.
// The Screens page (pictures of every screen and pop-up) comes from a provider the page hands to WordifyStudio.screens:
// plain files from the template's index.html, decrypted ones from the password page. Without one there is no Screens.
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

  // The Screens page: built once a provider gives it pictures; open over the game, which keeps running under it.
  var TABS_HEIGHT = 56;
  var screens = null, screensOpen = false, viewerAt = -1, viewerToken = 0;
  var audioContexts = [];

  // Keys that went down on the page (a focused button, the Screens page): their repeats never reach the game, even after
  // the page gives the keys back, until the key is released or pressed afresh.
  var heldOnPage = {};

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
    // A narrow computer window: the game alone, under the same Game / Screens tabs. A phone keeps its whole screen.
    var tabbed = !studio && !isTouch && !!(screens && screens.page);
    document.body.classList.toggle("studio", studio);
    document.body.classList.toggle("tabbed", tabbed);
    if (studio) {
      // With Screens, the Game / Screens tabs stand above the phone frame.
      var tabs = screens && screens.page ? TABS_HEIGHT : 0;
      var size = studioSizes(width, height - tabs);
      var screenRadius = Math.round(Math.min(40, size.screenWidth * 0.085));
      frame.style.top = tabs + size.margin + "px";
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
      if (tabbed) {
        frame.style.top = TABS_HEIGHT + "px";
        height -= TABS_HEIGHT;
      }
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
    if (event.type === "keyup") {
      delete heldOnPage[event.code];
      return;
    }

    // Screens open: no key reaches the game; the page uses its own.
    if (screensOpen) {
      heldOnPage[event.code] = true;
      onScreensKey(event);
      return;
    }

    // Only its repeats: a Mac sends no release for a letter pressed with Cmd, so a fresh press of that key is the game's.
    if (heldOnPage[event.code]) {
      if (event.repeat) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      delete heldOnPage[event.code];
    }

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
      heldOnPage[event.code] = true;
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
    if (screensOpen || isTextField(event.target)) return;
    var focused = document.activeElement;
    if (focused && focused !== document.body && board.contains(focused)) focused.blur();
    var canvas = stage && stage.querySelector("canvas");
    if (canvas) canvas.focus({ preventScroll: true });
  }

  // The page loses focus with a key held: the game lets it go (the key's release never comes).
  function releaseKeys() {
    heldOnPage = {};
    if (instance) {
      try { instance.SendMessage("WebStudio", "ReleaseKeys"); } catch (e) { /* not started yet */ }
    }
  }

  // ---- The game's sound while Screens is open ------------------------------------------------------------------------

  // Every audio context the game makes is known here (this file loads before the game), so Screens can hold the game's
  // sound: opening it suspends every context, one the game makes while it is open included, and the game cannot resume
  // one by itself meanwhile; closing it resumes them all. The game's own Sound setting is never touched, and sound the
  // player turned off stays off, since that setting keeps the game from playing anything (see quietGame).
  function watchAudio() {
    var Real = window.AudioContext || window.webkitAudioContext;
    if (!Real) return;
    function Watched(options) {
      var context = options === undefined ? new Real() : new Real(options);
      var resume = context.resume;
      var entry = { context: context, resume: resume };
      context.resume = function () {
        if (screensOpen) return Promise.resolve();
        return resume.apply(context, arguments);
      };
      audioContexts.push(entry);
      // Made while Screens is open (it was opened on the loading cover): held from the start.
      if (screensOpen) hold(context);
      return context;
    }
    Watched.prototype = Real.prototype;
    if (window.AudioContext) window.AudioContext = Watched;
    if (window.webkitAudioContext) window.webkitAudioContext = Watched;
  }

  function hold(context) {
    try {
      if (context.state !== "closed") Promise.resolve(context.suspend()).catch(function () {});
    } catch (e) { /* nothing to hold */ }
  }

  // Open: every context is held, whatever its state says (a resume still under way reads "suspended"). Close: every one
  // runs again. That never brings back sound the player turned off: the game's Sound setting stops it from playing at all
  // (AudioMaster checks it), it never suspends a context.
  function quietGame(isQuiet) {
    audioContexts.forEach(function (entry) {
      if (isQuiet) {
        hold(entry.context);
        return;
      }
      try {
        if (entry.context.state !== "closed") Promise.resolve(entry.resume.call(entry.context)).catch(function () {});
      } catch (e) { /* a closed context: nothing to give back */ }
    });
  }

  // ---- Screens: a picture of every screen and pop-up ------------------------------------------------------------------

  function plain(value) {
    return typeof value === "string" ? value.trim() : value === undefined || value === null ? "" : String(value);
  }

  // screens.json's groups, read defensively: an item needs a picture; a group needs an item; main pictures come first.
  function readGroups(data) {
    if (!data || !Array.isArray(data.groups)) return [];
    return data.groups.map(function (group) {
      var items = (group && Array.isArray(group.items) ? group.items : []).filter(function (item) {
        return item && typeof item.image === "string" && item.image.length > 0;
      }).map(function (item) {
        return { title: plain(item.title) || item.image, how: plain(item.how), image: item.image,
                 main: item.main === true, hidden: item.hidden === true };
      });
      items = items.filter(function (item) { return item.main; }).concat(items.filter(function (item) { return !item.main; }));
      return { title: plain(group && group.title) || "Screens", items: items };
    }).filter(function (group) { return group.items.length > 0; });
  }

  function takenLine(taken, count) {
    var when = plain(taken);
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(when);
    if (match) {
      var date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
      if (!isNaN(date)) when = date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    }
    var total = count + (count === 1 ? " picture" : " pictures");
    return when ? total + ", taken " + when : total;
  }

  function offerScreens(provider) {
    if (screens || !provider || typeof provider.index !== "function" || typeof provider.picture !== "function") return;
    screens = { provider: provider };
    // A failed request (not a missing folder, which answers null) is asked once more.
    function ask() { return Promise.resolve().then(function () { return provider.index(); }); }
    ask().catch(function () {
      return new Promise(function (resolve) { setTimeout(resolve, 2000); }).then(ask);
    }).then(function (data) {
      var groups = readGroups(data);
      if (!groups.length) {
        screens = null;
        return;
      }
      buildScreens(data, groups);
    }).catch(function () { screens = null; });
  }

  function smallButton(className, text, label) {
    var made = element("button", className, text);
    made.type = "button";
    if (label) made.setAttribute("aria-label", label);
    return made;
  }

  function buildScreens(data, groups) {
    var page = element("section", "screens-page");
    page.id = "screens-page";
    page.hidden = true;
    page.tabIndex = -1;
    page.setAttribute("aria-label", "Screens");

    var head = element("div", "screens-head");
    var top = element("div", "screens-top");
    var titles = element("div", "screens-titles");
    titles.appendChild(element("h1", "", "Screens"));
    var count = groups.reduce(function (sum, group) { return sum + group.items.length; }, 0);
    titles.appendChild(element("p", "screens-date", takenLine(data.taken, count)));
    top.appendChild(titles);
    var close = smallButton("screens-close", "Close", "Close Screens and go back to the game");
    close.addEventListener("click", closeScreens);
    top.appendChild(close);
    head.appendChild(top);

    var search = element("input", "screens-search");
    search.type = "search";
    search.placeholder = "Find a screen by name";
    search.autocomplete = "off";
    search.spellcheck = false;
    search.setAttribute("aria-label", "Find a screen by name");
    head.appendChild(search);
    var jump = element("nav", "screens-jump");
    jump.setAttribute("aria-label", "Groups");
    head.appendChild(jump);

    var body = element("div", "screens-body");
    var none = element("p", "screens-none", "No screen has that name.");
    none.hidden = true;
    var sections = [], cards = [];
    groups.forEach(function (group) {
      var section = element("section", "screens-group");
      var title = element("h2", "", group.title);
      title.appendChild(element("span", "screens-count", String(group.items.length)));
      section.appendChild(title);
      var grid = element("div", "screens-grid");
      var own = group.items.map(function (item) {
        var card = screenCard(item);
        grid.appendChild(card.figure);
        cards.push(card);
        return card;
      });
      section.appendChild(grid);
      body.appendChild(section);
      var go = smallButton("screens-jump-button", group.title);
      go.addEventListener("click", function () {
        body.scrollTo({ top: section.offsetTop - body.offsetTop, behavior: "smooth" });
      });
      jump.appendChild(go);
      sections.push({ section: section, button: go, cards: own });
    });
    body.appendChild(none);
    page.appendChild(head);
    page.appendChild(body);
    document.body.appendChild(page);

    screens.page = page;
    screens.body = body;
    screens.search = search;
    screens.sections = sections;
    screens.cards = cards;
    screens.none = none;
    search.addEventListener("input", filterScreens);

    // A picture loads when it comes near the window, never before Screens is opened.
    if ("IntersectionObserver" in window) {
      screens.observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          screens.observer.unobserve(entry.target);
          loadCard(entry.target.screenCard);
        });
      }, { root: body, rootMargin: "700px 0px" });
      cards.forEach(function (card) { screens.observer.observe(card.shot); });
    } else {
      screens.loadAll = true;
    }

    buildViewer();
    buildEntries();
    fit();
  }

  function screenCard(item) {
    var figure = element("figure", "screen-card" + (item.main ? " main" : "") + (item.hidden ? " not-in-game" : ""));
    var shot = element("div", "shot");
    var open = smallButton("shot-open", undefined, item.title + (item.hidden ? " (not in the game)" : "") + ": open full size");
    var picture = element("img");
    picture.alt = item.title;
    picture.decoding = "async";
    picture.draggable = false;
    open.appendChild(picture);
    shot.appendChild(open);
    if (item.hidden) shot.appendChild(element("span", "shot-badge", "Not in the game"));
    var failed = element("div", "shot-failed");
    failed.appendChild(element("span", "", "The picture did not load."));
    var retry = smallButton("shot-retry", "Try again", "Try again: " + item.title);
    failed.appendChild(retry);
    shot.appendChild(failed);
    figure.appendChild(shot);
    var caption = element("figcaption");
    caption.appendChild(element("strong", "", item.title));
    if (item.how) caption.appendChild(element("span", "how", item.how));
    figure.appendChild(caption);

    var card = { item: item, figure: figure, shot: shot, open: open, picture: picture, state: "idle" };
    shot.screenCard = card;
    open.addEventListener("click", function () { openViewer(card); });
    retry.addEventListener("click", function () { loadCard(card); });
    return card;
  }

  function loadCard(card) {
    if (card.state === "loading" || card.state === "loaded") return;
    card.state = "loading";
    card.figure.classList.remove("failed");
    Promise.resolve().then(function () { return screens.provider.picture(card.item.image); }).then(function (url) {
      return new Promise(function (resolve, reject) {
        card.picture.onload = resolve;
        card.picture.onerror = reject;
        card.picture.src = url;
      });
    }).then(function () {
      card.state = "loaded";
      card.figure.classList.add("loaded");
    }, function () {
      card.state = "failed";
      card.picture.removeAttribute("src");
      card.figure.classList.add("failed");
    });
  }

  function filterScreens() {
    var wanted = screens.search.value.trim().toLowerCase();
    var any = false;
    screens.sections.forEach(function (section) {
      var shown = 0;
      section.cards.forEach(function (card) {
        var match = !wanted || card.item.title.toLowerCase().indexOf(wanted) >= 0;
        card.figure.hidden = !match;
        if (match) shown++;
      });
      section.section.hidden = shown === 0;
      section.button.hidden = shown === 0;
      any = any || shown > 0;
    });
    screens.none.hidden = any;
  }

  // The ways in: Game / Screens tabs above the game on a computer, a Screens button on the board over the game (a phone), and one on
  // the loading cover so a phone can look while the game is still loading.
  function buildEntries() {
    var tabs = element("div", "screens-tabs");
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "Wordify");
    var gameTab = smallButton("screens-tab", "Game");
    var screensTab = smallButton("screens-tab", "Screens");
    [gameTab, screensTab].forEach(function (tab) {
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", tab === gameTab ? "stage" : "screens-page");
      tabs.appendChild(tab);
    });
    // Game always hands the keys to the game, also when it was already showing.
    gameTab.addEventListener("click", function () {
      closeScreens();
      focusGame();
    });
    screensTab.addEventListener("click", openScreens);
    document.body.appendChild(tabs);
    screens.tabs = { game: gameTab, screens: screensTab };
    showTabs();

    var onBoard = board && board.querySelector(".board-screens");
    if (onBoard) onBoard.hidden = false;

    var loadingCover = stage && stage.querySelector("#loading");
    if (loadingCover) {
      var look = smallButton("screens-loading-link", "See the screens");
      look.addEventListener("click", openScreens);
      loadingCover.appendChild(look);
    }
  }

  function showTabs() {
    if (!screens || !screens.tabs) return;
    screens.tabs.game.setAttribute("aria-selected", String(!screensOpen));
    screens.tabs.screens.setAttribute("aria-selected", String(screensOpen));
  }

  function openScreens() {
    if (!screens || !screens.page || screensOpen) return;
    screensOpen = true;
    hideTip();
    setOverlay(false);
    releaseKeys();
    quietGame(true);
    screens.page.hidden = false;
    document.body.classList.add("screens-open");
    showTabs();
    if (screens.loadAll) screens.cards.forEach(loadCard);
    screens.page.focus({ preventScroll: true });
  }

  function closeScreens() {
    if (!screensOpen) return;
    closeViewer(false);
    screensOpen = false;
    screens.page.hidden = true;
    document.body.classList.remove("screens-open");
    showTabs();
    quietGame(false);
    focusGame();
  }

  function focusGame() {
    var canvas = stage && stage.querySelector("canvas");
    if (canvas) canvas.focus({ preventScroll: true });
  }

  // ---- One picture, full size ---------------------------------------------------------------------------------------

  function buildViewer() {
    var viewer = element("div", "screens-viewer");
    viewer.hidden = true;
    viewer.setAttribute("role", "dialog");
    viewer.setAttribute("aria-modal", "true");
    viewer.setAttribute("aria-label", "Screen, full size");
    var close = smallButton("viewer-close", "×", "Close the picture");
    var previous = smallButton("viewer-step previous", "‹", "Previous screen");
    var next = smallButton("viewer-step next", "›", "Next screen");
    var holder = element("figure", "viewer-figure");
    var frameBox = element("div", "viewer-shot");
    var picture = element("img");
    picture.draggable = false;
    var waiting = element("div", "viewer-wait", "Loading…");
    var failed = element("div", "viewer-failed");
    failed.appendChild(element("span", "", "The picture did not load."));
    var retry = smallButton("shot-retry", "Try again");
    failed.appendChild(retry);
    frameBox.appendChild(picture);
    frameBox.appendChild(waiting);
    frameBox.appendChild(failed);
    var caption = element("figcaption");
    var title = element("strong");
    var badge = element("span", "shot-badge", "Not in the game");
    var how = element("span", "how");
    var place = element("span", "viewer-place");
    caption.appendChild(title);
    caption.appendChild(badge);
    caption.appendChild(how);
    caption.appendChild(place);
    holder.appendChild(frameBox);
    holder.appendChild(caption);
    viewer.appendChild(holder);
    viewer.appendChild(previous);
    viewer.appendChild(next);
    viewer.appendChild(close);
    document.body.appendChild(viewer);

    close.addEventListener("click", function () { closeViewer(true); });
    previous.addEventListener("click", function () { stepViewer(-1); });
    next.addEventListener("click", function () { stepViewer(1); });
    retry.addEventListener("click", function () { showInViewer(); });

    // A tap outside the picture and its buttons closes it; a sideways swipe goes to the next or previous picture.
    // A second finger (a pinch) cancels the swipe.
    var pressAt = null, swiped = false;
    viewer.addEventListener("pointerdown", function (event) {
      if (!event.isPrimary) {
        pressAt = null;
        return;
      }
      pressAt = { x: event.clientX, y: event.clientY };
      swiped = false;
    });
    viewer.addEventListener("pointerup", function (event) {
      if (!event.isPrimary || !pressAt) return;
      var dx = event.clientX - pressAt.x, dy = event.clientY - pressAt.y;
      pressAt = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
        swiped = true;
        stepViewer(dx < 0 ? 1 : -1);
      }
    });
    viewer.addEventListener("pointercancel", function () { pressAt = null; });
    viewer.addEventListener("click", function (event) {
      if (swiped) {
        swiped = false;
        return;
      }
      if (event.target === viewer || event.target === holder || event.target === caption) closeViewer(true);
    });

    screens.viewer = { box: viewer, picture: picture, waiting: waiting, failed: failed, title: title, badge: badge, how: how,
                       place: place, close: close, previous: previous, next: next, retry: retry, from: null };
  }

  function visibleCards() {
    return screens.cards.filter(function (card) { return !card.figure.hidden; });
  }

  function openViewer(card) {
    var list = visibleCards();
    viewerAt = list.indexOf(card);
    if (viewerAt < 0) return;
    screens.viewer.from = card.open;
    screens.viewer.box.hidden = false;
    showInViewer();
    screens.viewer.close.focus({ preventScroll: true });
  }

  function closeViewer(giveFocusBack) {
    if (!screens || !screens.viewer || screens.viewer.box.hidden) return;
    screens.viewer.box.hidden = true;
    screens.viewer.picture.removeAttribute("src");
    viewerAt = -1;
    viewerToken++;
    if (giveFocusBack && screens.viewer.from) screens.viewer.from.focus({ preventScroll: true });
  }

  function stepViewer(by) {
    var list = visibleCards();
    if (viewerAt < 0 || !list.length) return;
    viewerAt = (viewerAt + by + list.length) % list.length;
    screens.viewer.from = list[viewerAt].open;
    showInViewer();
  }

  function showInViewer() {
    var list = visibleCards();
    var card = list[viewerAt];
    if (!card) return;
    var view = screens.viewer, item = card.item, token = ++viewerToken;
    view.title.textContent = item.title;
    view.how.textContent = item.how;
    view.badge.hidden = !item.hidden;
    view.place.textContent = (viewerAt + 1) + " of " + list.length;
    view.previous.hidden = view.next.hidden = list.length < 2;
    view.picture.alt = item.title;
    view.picture.removeAttribute("src");
    view.box.classList.remove("failed", "loaded");
    Promise.resolve().then(function () { return screens.provider.picture(item.image); }).then(function (url) {
      if (token !== viewerToken) return;
      return new Promise(function (resolve, reject) {
        view.picture.onload = resolve;
        view.picture.onerror = reject;
        view.picture.src = url;
      }).then(function () { if (token === viewerToken) view.box.classList.add("loaded"); });
    }).catch(function () {
      if (token === viewerToken) view.box.classList.add("failed");
    });
  }

  // Keys while Screens is open: never the game's. Escape closes the picture, then Screens (a search with text in it clears
  // first, as a search box does); the arrows step through the pictures while one is open.
  function onScreensKey(event) {
    event.stopImmediatePropagation();
    if (event.type !== "keydown") return;
    var viewerOpen = screens && screens.viewer && !screens.viewer.box.hidden;
    if (event.key === "Escape") {
      if (event.repeat) {
        event.preventDefault();
        return;
      }
      if (viewerOpen) {
        event.preventDefault();
        closeViewer(true);
      } else if (!(event.target === screens.search && screens.search.value)) {
        event.preventDefault();
        closeScreens();
      }
      return;
    }
    if (viewerOpen && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      stepViewer(event.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    // Focus stays inside the open picture.
    if (viewerOpen && event.key === "Tab") {
      var view = screens.viewer;
      var stops = [view.previous, view.next, view.close].filter(function (b) { return !b.hidden; });
      if (view.box.classList.contains("failed")) stops.unshift(view.retry);
      var at = stops.indexOf(document.activeElement);
      event.preventDefault();
      stops[(at + (event.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
    }
  }

  watchAudio();

  window.wordifyStudio = { receive: receive };

  window.WordifyStudio = {
    // frame holds stage; stage holds the canvas and the page's own covers.
    setup: function (frameElement, stageElement) {
      frame = frameElement;
      stage = stageElement;
      board = element("div", "studio-board");
      // Over the game (a phone): Screens, when there are pictures, and Close.
      var bar = element("div", "board-bar");
      var screensButton = element("button", "board-screens", "Screens");
      screensButton.type = "button";
      screensButton.hidden = true;
      screensButton.addEventListener("click", openScreens);
      var close = element("button", "board-close", "Close");
      close.type = "button";
      close.addEventListener("click", function () { setOverlay(false); });
      bar.appendChild(screensButton);
      bar.appendChild(close);
      board.appendChild(bar);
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

    // The pictures for the Screens page: { index() -> Promise of screens.json's object or null,
    // picture(fileName) -> Promise of a URL for an <img> }. Called once; nothing appears without pictures.
    screens: offerScreens,

    // Whether the Screens page is open: the page then leaves the keyboard focus where it is.
    isScreensOpen: function () { return screensOpen; },
  };
})();
