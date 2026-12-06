-- Written by rex-bots when you added it to Rex. To undo that, delete this file and the
-- require("rex-bots") line in init.lua, then run: rex config reload
-- The program that starts bots keeps running until Rex's server stops. To stop it now, run:
-- pkill -f '^rex-bots background$'

local LABEL = "Bots"

-- Brings the list back after the Rex server restarts.
rex.set("resume.trust.rex-bots", { command = { "rex-bots" }, detect = true })

-- Starts bots whenever Rex is open, with or without the list. Rex runs this each time it loads
-- its config, so it does nothing while the program that starts bots is already running. Rex's
-- server has a bare PATH, so this one is the list's own from when you added it.
rex.exec.start(
  { "/bin/sh", "-c", [[pgrep -U "$(id -u)" -f '@RUNNING@' >/dev/null || exec rex-bots background]] },
  { detach = true, stdout = false, stderr = false, env = { PATH = "@PATH@" } }
)

rex.action{
  name = "rex_bots",
  title = LABEL,
  description = "Go to your list of bots, or open it",
  keywords = "schedule cron agents claude",
  run = function()
    local view, err = rex.session.view{}
    if err ~= nil then error(err, 0) end
    for _, window in ipairs(view.windows or {}) do
      if window.label == LABEL then
        local _, failed = rex.session.focus_window{ window_id = window.window_id }
        if failed ~= nil then error(failed, 0) end
        return
      end
    end
    local _, failed = rex.session.new_window{
      window_label = LABEL,
      layout = rex.layout.block{
        flavor = "com.superlogical.terminal.shell",
        options = { command = { "rex-bots" }, interactive = true },
      },
    }
    if failed ~= nil then error(failed, 0) end
  end,
}
