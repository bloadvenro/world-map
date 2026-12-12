import './quiz.css'
import type { Country } from './atlas'

function shuffled<T>(items: T[]) {
  const result = items.slice()
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

// These flags look nearly identical in the atlas's standard 4:3 format.
const lookalikes = [['id', 'mc'], ['td', 'ro'], ['nl', 'lu']]

export function createQuiz(
  countries: Country[],
  speak: (code: string) => void,
  showCountry: (country: Country) => void,
) {
  const show = document.querySelector<HTMLButtonElement>('#show-country')!
  const flag = document.querySelector<HTMLImageElement>('#quiz-flag')!
  const answers = document.querySelector<HTMLElement>('#answers')!
  const template = document.querySelector<HTMLTemplateElement>('#option')!
  const feedback = document.querySelector<HTMLElement>('#feedback')!
  const action = document.querySelector<HTMLButtonElement>('#answer')!
  let deck: Country[] = []
  let current: Country | undefined

  function next() {
    if (!deck.length) {
      deck = shuffled(countries)
      if (deck.at(-1) === current) deck.reverse()
    }
    const target = deck.pop()!
    current = target
    const similar = lookalikes.find((pair) => pair.includes(target.code))
    const others = shuffled(
      countries.filter((c) => c !== target && !similar?.includes(c.code)),
    ).slice(0, 3)
    const options = shuffled([target, ...others])
    let selected: HTMLButtonElement | undefined
    flag.src = target.flag.src
    feedback.textContent = ''
    action.textContent = 'Ответить'
    action.disabled = true
    show.hidden = true
    answers.replaceChildren()
    const buttons = options.map((country) => {
      const button = template.content.firstElementChild!.cloneNode(true) as HTMLButtonElement
      button.querySelector('span')!.textContent = country.name
      button.onclick = () => {
        selected?.setAttribute('aria-pressed', 'false')
        selected = button
        button.setAttribute('aria-pressed', 'true')
        action.disabled = false
        speak(country.code)
      }
      answers.append(button)
      return button
    })
    action.onclick = () => {
      if (!selected) return
      const correct = buttons[options.indexOf(target)]
      for (const button of buttons) button.disabled = true
      if (selected !== correct) selected.className = 'wrong'
      correct.className = 'correct'
      feedback.textContent = selected === correct
        ? 'Верно! Молодец!'
        : 'Правильный ответ — ' + target.name
      show.hidden = false
      show.onclick = () => showCountry(target)
      action.textContent = 'Следующий флаг →'
      action.onclick = () => {
        next()
        answers.querySelector('button')!.focus({ preventScroll: true })
      }
    }
  }

  return () => {
    if (!current) next()
  }
}
