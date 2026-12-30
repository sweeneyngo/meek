assert(run:match("^[%w._%-]+$"))
local i=1
local function path() return dir.."snapshot-"..i..".json" end
while r.file_exists(path()) do i=i+1 end
local f=assert(io.open(path(),"w"))
assert(f:write(('{"schema":1,"run":"%s","capture":%s,"vocal":%s,"instrumental":%s,"variant":%s,"native":%s%s}\n')
  :format(run,event or "null",a,b,variant,slots,failure)))
assert(f:close())
r.ShowMessageBox("Wrote snapshot-"..i..".json","Meek",0)
