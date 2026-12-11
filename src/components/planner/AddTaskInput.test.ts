import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AddTaskInput } from './AddTaskInput'

describe('AddTaskInput', () => {
  it('offers a length before the task is added, between the field and Add', () => {
    const html = renderToStaticMarkup(createElement(AddTaskInput, { placeholder: 'Add a task', onAdd: () => {} }))
    expect(html).toContain('aria-label="Length of the new task: not set"')
    expect(html).toContain('>Time<')
    expect(html.indexOf('name="new-task"')).toBeLessThan(html.indexOf('Length of the new task'))
    expect(html.indexOf('Length of the new task')).toBeLessThan(html.indexOf('aria-label="Add task"'))
  })
})
