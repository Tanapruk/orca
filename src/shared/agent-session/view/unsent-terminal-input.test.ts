import { expect, it } from 'vitest'
import { parseUnsentTerminalInput } from './unsent-terminal-input'

// A label read as plain words lets a move or a send delete the picture or paste without asking.
it('tells pictures and pastes from words, also where a narrow terminal wraps the label', () => {
  expect(parseUnsentTerminalInput('sort by port\n\nthen by name')).toEqual({
    words: 'sort by port\n\nthen by name',
    loss: null
  })
  expect(parseUnsentTerminalInput('what is on [Image\n#1] here')).toEqual({
    words: 'what is on  here',
    loss: 'picture'
  })
  expect(parseUnsentTerminalInput('[Pasted text #2 +29\nlines] fix this')).toEqual({
    words: 'fix this',
    loss: 'paste'
  })
  expect(parseUnsentTerminalInput('[Image #1] [Pasted Content 2048 chars] #2')).toEqual({
    words: '',
    loss: 'picture-and-paste'
  })
})
