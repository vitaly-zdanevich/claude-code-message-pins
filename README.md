# claude-code-message-pins

A mod (plugin) for [Claude Code](https://claude.com/claude-code) that pins a question together with its answer, so that you can list the pins later, read them again and switch to the session they came from.

## Commands

| Command | What it does |
| --- | --- |
| `/pin` | pins the last question and its final answer |
| `/pin My title` | the same, with your own title |
| `/pin 3 My title` | pins the third answer from the end |
| `/pins` | lists the pins of all sessions |
| `/pins some text` | lists only the pins that contain the text |

In the list, `1`-`9` opens a pin. In an open pin:

| Key | What it does |
| --- | --- |
| `s` | switches to the session of the pin, and in the fullscreen layout scrolls to the question |
| `c` | copies the answer |
| `d` | removes the pin |
| `b` | goes back to the list |
| Esc | closes the pane |

## Mouse

In the fullscreen layout (`/tui fullscreen`), every finished answer has a `📌 Pin` button under it, at the right edge. A click pins the answer with its question. The button then says `📌 Pinned`, and a second click unpins it. To read a pin, open it from `/pins`.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install pins --marketplace vitaly-zdanevich/claude-code-message-pins
```

Or from a shell:

```bash
claude plugin install pins --marketplace vitaly-zdanevich/claude-code-message-pins
```

Made and tested with Claude Code 2.1.358 on Linux.

## Limits

- Scrolling to the question and the `📌 Pin` button work only in the fullscreen layout. In the default one, the pane shows the saved text.
- There is no right-click menu: Claude Code passes right clicks to mods only in its desktop app.
- Switching works only between the sessions of one project. For a pin of another project, the pane shows the `claude --resume` command to run.
- `/pin` and the button see only the questions asked since the last compaction. Pins made before it keep their text.
- An answer longer than 60,000 characters is cut.

## Privacy

The mod sends nothing anywhere. The pins are kept on your machine as plain text, in `~/.claude/plugins/store/`, until you remove them.

## Development

```bash
claude --plugin-dir .
claude plugin validate .
claude plugin test .
```

## License

[MIT](LICENSE)
