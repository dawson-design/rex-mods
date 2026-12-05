-- Written by rex-bots when you clicked "Add". To undo it, delete this file and the
-- require("rex-bots") line in init.lua, then run: rex config reload

local LABEL = "Bots"

-- Brings the list back after the Rex server restarts.
rex.set("resume.trust.rex-bots", { command = { "rex-bots" }, detect = true })

rex.action{
  name = "rex_bots",
  title = LABEL,
  description = "Go to your list of bots, or open it",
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
