from pathlib import Path
import ast,subprocess
source=Path("tts-server/tts_server.py").read_text()
tree=ast.parse(source)
functions={"encode_telegram_opus","accepts_telegram_opus"}
nodes=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in functions]
assert len(nodes)==2
ns={"subprocess":subprocess}
exec(compile(ast.Module(body=nodes,type_ignores=[]),"<tested-producer-functions>","exec"),ns)
accept=ns["accepts_telegram_opus"]
assert accept("audio/ogg, audio/mpeg")
assert accept("audio/ogg; q=0.5")
assert not accept("*/*")
assert not accept("audio/wav")
assert not accept("audio/ogg; q=0")
assert not accept("audio/ogg; q=invalid")
print("PASS explicit negotiation only; older clients still get WAV")
encode=ns["encode_telegram_opus"]
import io,wave
buf=io.BytesIO()
with wave.open(buf,"wb") as f:
 f.setnchannels(1);f.setsampwidth(2);f.setframerate(24000);f.writeframes(b"\0" * 9600)
wav=buf.getvalue()
ogg=encode(wav)
assert ogg.startswith(b"OggS") and b"OpusHead" in ogg[:512]
assert subprocess.run(["ffprobe","-v","error","-show_entries","stream=codec_name","-of","default=nw=1:nk=1","pipe:0"],input=ogg,capture_output=True,check=True).stdout.strip()==b"opus"
try:
 encode(b"bad audio")
except RuntimeError:
 pass
else:
 raise AssertionError("bad input encoded")
print("PASS real local WAV converts to decodable mono Opus; corrupt audio fails")
