# The component's .zip, mounted by an AI that had nothing else (2027-01-01)

**Setup.** A fresh AI got only the unzipped export of `prueba_aia` with voice and ears (decision 30), a headless Chrome and a pretend microphone
with two recordings in Spanish. It did not see the project. The ears' files were packed for the test: they were not in the repo.

**Task.** A small Vite app of its own to talk with the character by text and by voice, with a pretend AI that streams, tried once built.

**Result: done, 8.5/10.** Without reading the component's code: the build with its 4 files, a text turn, a voice turn, a recording played while
it talks (not heard), an answer that fails halfway, stop, microphone refused and a wrong address. No bug confirmed.

| What was unclear | What was done |
| --- | --- |
| Stop: nothing said to abort the AI's request, nor what to keep in the history, and the example did not do it | The example aborts, and the guide says both |
| The progress reaches 1 and it still takes seconds to get ready | Said, and the example shows "Getting ready…" |
| `load()` rejected without an `error.code` | `no-file`, as in `listen` |
| `instructions` tells the AI to turn on the background, and the guide says the app does | "unless you are told that the app does it" |
| `talk.text` runs ahead of the voice, and `talk.letter` was only in the `.js` | Said, for captions |
| `{chat: false}` again after a stop or a failure was only in the example | Said |
| The example explains 3 of the 6 error codes | Left: it shows the component's message for the others |
| With a wrong address, the files are asked for again at later calls | Left: it is how it recovers |

Tried again after the changes: stopping halfway through the answer and while it talks, then a turn by voice.

**Not tried:** a real microphone and speakers, other browsers, a Content-Security-Policy, React.
