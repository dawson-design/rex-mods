-- Written by rex-bots @VERSION@ when you added it to Rex. Each new version of the list writes this
-- file again when it starts, so changes you make here are lost. To undo adding it, delete this
-- file and the require("rex-bots") line in init.lua, then run: rex config reload
-- The program that starts bots keeps running until Rex's server stops. To stop it now, run:
-- pkill -U "$(id -u)" -f '@RUNNING@'

local LABEL = "Bots"

-- Rex's server has a bare PATH, so rex-bots runs with the list's own from when you added it.
local env = { PATH = "@PATH@" }

-- Brings the list back after the Rex server restarts.
rex.set("resume.trust.rex-bots", { command = { "rex-bots" }, detect = true })

-- Starts bots whenever Rex is open, with or without the list. Rex runs this each time it loads
-- its config, so it does nothing while the program that starts bots is already running.
rex.exec.start(
  { "/bin/sh", "-c", [[pgrep -U "$(id -u)" -f '@RUNNING@' >/dev/null || exec rex-bots background]] },
  { detach = true, stdout = false, stderr = false, env = env }
)

local function check(_, err)
  if err ~= nil then error(err, 0) end
end

-- What rex-bots prints, run with these arguments. Fails with rex-bots's reason when it fails.
-- session: where a tab it opens goes, as Rex runs it outside any tab.
local function rex_bots(args, session)
  local argv = { "rex-bots", unpack(args) }
  local result, err = rex.exec(argv, { env = { PATH = env.PATH, REX_SESSION = session } })
  if result == nil then error(err, 0) end
  if result.ok then return result.stdout end
  local why = result.stderr:gsub("%s+$", "")
  error(why ~= "" and why or ("rex-bots ended with code " .. tostring(result.code)), 0)
end

-- The person's answer in the command palette, or nil when they cancelled.
local function answered(answer, why, detail)
  if answer ~= nil or why == "cancelled" then return answer end
  error("Rex couldn't ask: " .. (detail or why), 0)
end

-- The file of the bot the person picks, or nil when they cancel.
local function pick_bot()
  local bots = rex.json.decode(rex_bots({ "list" }))
  if bots == nil then error("rex-bots didn't list the bots.", 0) end
  if #bots == 0 then error("You have no bots to run yet.", 0) end
  local items = {}
  for _, bot in ipairs(bots) do
    items[#items + 1] = { id = bot.file, title = bot.name, detail = bot.schedule }
  end
  return answered(rex.ui.pick{ title = "Run a bot", placeholder = "Filter bots", items = items })
end

-- The list's tab in a session's view, or nil.
local function list_tab(view)
  for _, window in ipairs(view.windows or {}) do
    if window.label == LABEL then return window.window_id end
  end
end

-- Another session's view, or nil. A connection reads only the sessions it's attached to. An
-- app's reads them all, but rex do's only the one it runs in, so it attaches to the others,
-- when it can.
local function view_of(session_id)
  local view = rex.session.view{ session_id = session_id }
  if view ~= nil then return view end
  local ok, attached = pcall(rex.call, "session.attach", { session_id = session_id })
  if ok and attached then return rex.session.view{ session_id = session_id } end
end

-- The list's tab in a session other than this one, and that session, or nil. A session that
-- can't be read, as when it closes while it's looked at, is passed over. A Rex without rex.call
-- or session.list can't list its sessions, so none are looked at, and the list opens in this
-- one. Any other failure to list them is an error, so a second list doesn't open in its place.
local function list_elsewhere(here)
  if rex.call == nil then return nil end
  local list, err = rex.call("session.list")
  if err ~= nil and tostring(err):find("code=method_not_found", 1, true) then return nil end
  check(list, err)
  for _, session in ipairs(list.sessions or {}) do
    if session.session_id ~= here then
      local view = view_of(session.session_id)
      local window_id = view and list_tab(view)
      if window_id then return window_id, session.session_id end
    end
  end
end

-- Makes the tab its session's active one, then asks the app that ran the action to show it.
-- Run from the command line it doesn't ask, because rex do fails when no app takes the request.
-- In a script with no app attached, rex.client.queue raises an error, and a Rex without it has
-- nothing to ask, so neither stops the tab becoming active.
local function go_to(ctx, window_id, session_id)
  check(rex.session.focus_window{ session_id = session_id, window_id = window_id })
  if ctx and ctx.origin == "api" then return end
  pcall(function()
    rex.client.queue("session.select", { session_id = session_id, window_id = window_id })
  end)
end

-- Opens the list in the session the action ran in, named, since rex do has attached to others.
local function open_list(session_id)
  check(rex.session.new_window{
    session_id = session_id,
    window_label = LABEL,
    layout = rex.layout.block{
      flavor = "com.superlogical.terminal.shell",
      options = { command = { "rex-bots" }, interactive = true },
    },
  })
end

rex.action{
  name = "rex_bots",
  title = LABEL,
  description = "Go to your list of bots, or open it",
  keywords = "schedule cron agents claude",
  run = function(ctx)
    local view, err = rex.session.view{}
    if err ~= nil then error(err, 0) end
    local here = list_tab(view)
    if here then return check(rex.session.focus_window{ window_id = here }) end
    local window_id, session_id = list_elsewhere(view.session_id)
    if window_id then return go_to(ctx, window_id, session_id) end
    open_list(view.session_id)
  end,
}

rex.action{
  name = "rex_bots_run",
  title = "Run a Bot…",
  description = "Start one of your bots now",
  keywords = "bot bots run start now",
  args = { file = "string?" },
  run = function(_, args)
    local file = args.file or pick_bot()
    if file ~= nil then rex_bots({ "run", file }) end
  end,
}

rex.action{
  name = "rex_bots_new",
  title = "New Bot…",
  description = "Open Claude to make a bot",
  keywords = "bot bots new create make",
  args = { what = "string?" },
  run = function(ctx, args)
    local what = args.what or answered(rex.ui.input{ title = "What should the bot do?" })
    if what ~= nil then rex_bots({ "new", what }, ctx.session_id) end
  end,
}
