import { bound, el, formula, kw, literal, num, radius, rem, row, show, sides, stack, style, tree, v, when, words, themeBorder } from '@shadestack/plugin-sdk/build'
import type { Declarations, LocalStyle } from '@shadestack/styles'
import type { TreeNode } from '@shadestack/tree'
import { type BuildContext, type Starter, type Words, button, statusTexts, text } from './helpers'

// ─── the account starters (layout plan step 2) ───────────────────────────────────────────────────────────────────

/** What the account starters say, as SHADE's account page said it. */
const ACCOUNT_WORDS = {
  unavailable: { en: 'Accounts are not available on this site.', nl: 'Accounts zijn op deze site niet beschikbaar.' },
  signIn: { en: 'Sign in', nl: 'Inloggen' },
  signUp: { en: 'Create account', nl: 'Account maken' },
  name: { en: 'Name', nl: 'Naam' },
  email: { en: 'Email', nl: 'E-mail' },
  password: { en: 'Password', nl: 'Wachtwoord' },
  newPassword: { en: 'New password', nl: 'Nieuw wachtwoord' },
  passwordHelp: { en: 'At least 10 characters.', nl: 'Minstens 10 tekens.' },
  forgot: { en: 'Forgot your password?', nl: 'Wachtwoord vergeten?' },
  forgotHelp: { en: 'We send you a link to choose a new password.', nl: 'We sturen je een link om een nieuw wachtwoord te kiezen.' },
  sendLink: { en: 'Send me a link', nl: 'Stuur me een link' },
  backToSignIn: { en: 'Back to sign in', nl: 'Terug naar inloggen' },
  haveAccount: { en: 'Already have an account? Sign in', nl: 'Heb je al een account? Log in' },
  noAccount: { en: 'No account yet? Create one', nl: 'Nog geen account? Maak er een' },
  save: { en: 'Save password', nl: 'Wachtwoord opslaan' },
  myAccount: { en: 'My account', nl: 'Mijn account' },
  goToAccount: { en: 'Go to my account', nl: 'Naar mijn account' },
  signedIn: { en: 'You are signed in.', nl: 'Je bent ingelogd.' },
  signOut: { en: 'Sign out', nl: 'Uitloggen' },
  signedInAs: { en: 'Signed in as', nl: 'Ingelogd als' },
  deleteTitle: { en: 'Delete account', nl: 'Account verwijderen' },
  deleteHelp: { en: 'Your account and your data are removed for good. Enter your password to confirm.', nl: 'Je account en je gegevens worden definitief verwijderd. Vul je wachtwoord in om te bevestigen.' },
  delete: { en: 'Delete account', nl: 'Account verwijderen' },
  download: { en: 'Download my data', nl: 'Mijn gegevens downloaden' },
  downloadHelp: { en: 'Everything this site keeps about your email address, as a file.', nl: 'Alles wat deze site over je e-mailadres bewaart, als bestand.' },
  confirmTitle: { en: 'Confirm your email address', nl: 'E-mailadres bevestigen' },
  confirmHelp: { en: 'Enter the password you chose when you created the account.', nl: 'Vul het wachtwoord in dat je koos toen je het account maakte.' },
  confirm: { en: 'Confirm', nl: 'Bevestigen' },
  notYours: { en: 'Don\'t know the password, or did not create this account yourself? Choose a new password', nl: 'Weet je het wachtwoord niet, of heb je dit account niet zelf gemaakt? Kies een nieuw wachtwoord' },
  sending: { en: 'One moment…', nl: 'Even geduld…' },
  checkEmail: { en: 'Almost done: we sent you an email. Follow the link to confirm your email address.', nl: 'Bijna klaar: we hebben je een e-mail gestuurd. Klik op de link om je e-mailadres te bevestigen.' },
  notConfirmed: { en: 'Confirm your email address first, with the link in our email.', nl: 'Bevestig eerst je e-mailadres met de link uit onze e-mail.' },
  wrong: { en: 'That email address or password is not right.', nl: 'Dat e-mailadres of wachtwoord klopt niet.' },
  wrongPassword: { en: 'That password is not right.', nl: 'Dat wachtwoord klopt niet.' },
  confirmWrong: { en: 'That password does not belong to this account.', nl: 'Dat wachtwoord klopt niet bij dit account.' },
  exists: { en: 'There is already an account with this email address. Sign in, or ask for a new password.', nl: 'Er is al een account met dit e-mailadres. Log in, of vraag een nieuw wachtwoord aan.' },
  tooShort: { en: 'Choose a password of at least 10 characters.', nl: 'Kies een wachtwoord van minstens 10 tekens.' },
  linkSent: { en: 'If there is an account with this address, a link is in your inbox.', nl: 'Als er een account met dit adres is, staat er een link in je mailbox.' },
  passwordChanged: { en: 'Your password is changed. You can sign in now.', nl: 'Je wachtwoord is gewijzigd. Je kunt nu inloggen.' },
  linkExpired: { en: 'This link no longer works. Ask for a new one.', nl: 'Deze link werkt niet meer. Vraag een nieuwe aan.' },
  confirmed: { en: 'Your email address is confirmed. You are signed in.', nl: 'Je e-mailadres is bevestigd. Je bent ingelogd.' },
  deleted: { en: 'Your account is deleted.', nl: 'Je account is verwijderd.' },
  downloaded: { en: 'Your data is saved as a file.', nl: 'Je gegevens zijn als bestand opgeslagen.' },
  tooMany: { en: 'Too many attempts. Try again in a minute.', nl: 'Te veel pogingen. Probeer het over een minuut opnieuw.' },
  failed: { en: 'That did not work. Please try again.', nl: 'Dat is niet gelukt. Probeer het opnieuw.' }
} as const satisfies Record<string, Words>

/** The pages the account starters link to, as link properties an editor sets: where each part of the account is. */
const ACCOUNT_PAGES = {
  account: { label: { en: 'The account page', nl: 'De accountpagina' }, url: '/account' },
  signUp: { label: { en: 'The page to create an account', nl: 'De pagina om een account te maken' }, url: '/sign-up' },
  forgot: { label: { en: 'The page to choose a new password', nl: 'De pagina om een nieuw wachtwoord te kiezen' }, url: '/reset-password' },
  signedOut: { label: { en: 'Where signing out goes', nl: 'Waar uitloggen naartoe gaat' }, url: '/account' }
} as const

/** An account starter's link properties, and their defaults. */
function accountLinks(names: readonly (keyof typeof ACCOUNT_PAGES)[], label: BuildContext['label']) {
  return {
    props: Object.fromEntries(names.map(name => [name, { type: 'link' as const, label: label(ACCOUNT_PAGES[name].label) }])),
    defaults: Object.fromEntries(names.map(name => [name, { kind: 'url', url: ACCOUNT_PAGES[name].url }]))
  }
}

/** A labelled field of an account form: its words above, the control, and help below when it has some. */
function accountField(prefix: string, name: string, type: string, say: BuildContext['say'], words: Words, attributes: Record<string, unknown>, local: Record<string, LocalStyle>, help?: Words): TreeNode {
  const id = `${prefix}-${name}`
  local[id] = style(stack('space-1'))
  local[`${id}-control`] = style({ ...sides('padding', v('space-2'), v('space-3')), ...themeBorder(), ...radius(v('radius')), 'font-size': v('text-base') })
  return el(id, 'label', [
    el(`${id}-words`, 'span', [wordsOf(`${id}-text`, say(words))]),
    el(`${id}-control`, 'input', [], { name: literal(name), type: literal(type), required: literal(true), ...Object.fromEntries(Object.entries(attributes).map(([key, value]) => [key, literal(value)])) }),
    ...(help ? [el(`${id}-help`, 'small', [wordsOf(`${id}-help-text`, say(help))])] : [])
  ])
}

/** An account form: its fields, its button and what the step said, sent by the account action on submit. */
function accountForm(prefix: string, children: TreeNode[], submit: Words, actions: unknown[], say: BuildContext['say'], local: Record<string, LocalStyle>, danger = false): TreeNode {
  local[`${prefix}-form`] = style(stack('space-4'))
  local[`${prefix}-submit`] = style({ 'justify-self': kw('start'), ...sides('padding', v('space-3'), v('space-6')), ...radius(v('radius')), 'background-color': v(danger ? 'color-text' : 'color-primary'), 'color': v(danger ? 'color-background' : 'color-primary-contrast'), 'font-weight': num(600) })
  return { ...el(`${prefix}-form`, 'form', [...children, el(`${prefix}-submit`, 'button', [wordsOf(`${prefix}-submit-text`, say(submit))], { type: literal('submit') })]), events: [{ on: 'submit', actions }] } as TreeNode
}

/** What a step said, in a live region: one text per status (`statusTexts`). */
function accountStatus(prefix: string, texts: Partial<Record<string, Words>>, say: BuildContext['say'], local: Record<string, LocalStyle>): TreeNode {
  local[`${prefix}-status`] = style({ 'font-weight': num(600) })
  return el(`${prefix}-status`, 'output', statusTexts(`${prefix}-status`, Object.fromEntries(Object.entries(texts).map(([status, words]) => [status, say(words!)]))))
}

/** A link to another of the account's pages, from a link property. */
function accountLink(id: string, page: keyof typeof ACCOUNT_PAGES, words: Words, say: BuildContext['say'], local: Record<string, LocalStyle>): TreeNode {
  local[id] = style({ 'color': v('color-primary'), 'font-weight': num(600) })
  return el(id, 'a', [wordsOf(`${id}-text`, say(words))], { href: bound(`props.${page}`) })
}

/** An account starter's island: reads the account on load (into `status`, and `user` when it keeps who is signed in). */
function accountIsland(prefix: string, state: Record<string, unknown>, onLoad: unknown[], children: TreeNode[], local: Record<string, LocalStyle>): TreeNode {
  local[`${prefix}-root`] = style({ ...stack('space-6'), 'max-width': rem(32) })
  return {
    id: `${prefix}-island`,
    type: 'island',
    render: 'client',
    state: { status: { type: 'text', initial: literal('') }, ...state },
    children: [{ ...el(`${prefix}-root`, 'div', children), events: [{ on: 'load', actions: onLoad }] } as TreeNode]
  } as TreeNode
}

const ifElse = (id: string, formula: string, then: TreeNode[], otherwise: TreeNode[]): TreeNode => ({ id, type: 'if', condition: bound(formula), then, else: otherwise }) as TreeNode
const accountHeading = (id: string, tag: string, words: Words, say: BuildContext['say']): TreeNode => el(id, tag, [wordsOf(`${id}-text`, say(words))])
const accountParagraph = (id: string, words: Words, say: BuildContext['say']): TreeNode => el(id, 'p', [wordsOf(`${id}-text`, say(words))])
const W = ACCOUNT_WORDS
/** A literal text node (`words`, under a name the helpers' `words` parameters don't hide). */
const wordsOf = words
/** Reads the account, and keeps what it said about the page opening (an email's link) apart from the steps after it. */
const READ_OPENED = [{ action: 'account', step: 'session', status: 'status' }, { action: 'setState', state: 'opened', value: formula('state.status') }]

export const ACCOUNT_STARTERS: readonly Starter[] = [
  {
    name: 'account',
    label: { en: 'Account', nl: 'Account' },
    build: ({ say, label }) => {
      const row: Declarations = { 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'align-items': kw('center'), 'justify-content': kw('space-between'), 'row-gap': v('space-3'), 'column-gap': v('space-3') }
      return {
        input: {
          label: label({ en: 'Account', nl: 'Account' }),
          tree: tree(el('account-root', 'div', [{
            id: 'account-island',
            type: 'island',
            render: 'server',
            children: [{
              id: 'account-if',
              type: 'if',
              condition: bound('visitor.signedIn'),
              then: [el('account-in', 'div', [
                el('account-greeting', 'p', [show('account-greeting-text', 'props.greeting + \' \' + (visitor.name ?? \'\')')]),
                el('account-link', 'a', [show('account-link-text', 'props.accountLabel')], { href: bound('props.account') })
              ])],
              else: [el('account-out', 'div', [
                el('account-invite', 'p', [show('account-invite-text', 'props.signedOut')]),
                el('account-sign-in', 'a', [show('account-sign-in-text', 'props.signInLabel')], { href: bound('props.account') })
              ])]
            } as TreeNode]
          } as TreeNode])),
          props: {
            greeting: text(label({ en: 'Greeting before their name', nl: 'Begroeting voor de naam' }), { required: true }),
            accountLabel: text(label({ en: 'Link to the account', nl: 'Link naar het account' }), { required: true }),
            signedOut: text(label({ en: 'Text for everyone else', nl: 'Tekst voor iedereen anders' }), { required: true }),
            signInLabel: text(label({ en: 'Link to sign in', nl: 'Link om in te loggen' }), { required: true }),
            account: { type: 'link', label: label({ en: 'The account page', nl: 'De accountpagina' }) }
          },
          slots: {},
          variants: {},
          defaults: {
            greeting: say({ en: 'Welcome back,', nl: 'Welkom terug,' }),
            accountLabel: say({ en: 'My account', nl: 'Mijn account' }),
            signedOut: say({ en: 'Have an account? Sign in to see your details.', nl: 'Heb je een account? Log in om je gegevens te zien.' }),
            signInLabel: say({ en: 'Sign in', nl: 'Inloggen' }),
            account: { kind: 'url', url: '/account' }
          }
        },
        local: {
          'account-root': style({ ...sides('padding', v('space-3'), v('space-4')), 'background-color': v('color-surface'), ...radius(v('radius')) }),
          'account-in': style(row),
          'account-out': style(row),
          'account-link': style({ 'font-weight': num(600), 'color': v('color-primary') }),
          'account-sign-in': style({ 'font-weight': num(600), 'color': v('color-primary') })
        },
        classes: []
      }
    }
  },
  {
    name: 'sign-in',
    label: { en: 'Sign in', nl: 'Inloggen' },
    build: ({ say, label }) => {
      const local: Record<string, LocalStyle> = {}
      const links = accountLinks(['account', 'signUp', 'forgot'], label)
      return {
        input: {
          label: label({ en: 'Sign in', nl: 'Inloggen' }),
          tree: tree(accountIsland('sign-in', { user: { type: 'account', initial: literal(null) } }, [{ action: 'account', step: 'session', status: 'status', user: 'user' }], [
            when('sign-in-unavailable', 'state.status == \'unavailable\'', [accountParagraph('sign-in-unavailable-text', W.unavailable, say)]),
            // Only for someone signed out: the account page shows this beside My account, which shows the rest.
            when('sign-in-out', '(state.user.email ?? \'\') == \'\' && state.status != \'unavailable\'', [
              accountHeading('sign-in-title', 'h2', W.signIn, say),
              accountForm('sign-in', [
                accountField('sign-in', 'email', 'email', say, W.email, { autocomplete: 'email' }, local),
                accountField('sign-in', 'password', 'password', say, W.password, { autocomplete: 'current-password' }, local)
              ], W.signIn, [{ action: 'account', step: 'signIn', status: 'status', user: 'user' }, { action: 'navigate', to: bound('props.account') }], say, local),
              accountStatus('sign-in', { sending: W.sending, wrong: W.wrong, notConfirmed: W.notConfirmed, tooMany: W.tooMany, failed: W.failed, linkExpired: W.linkExpired }, say, local),
              el('sign-in-links', 'p', [accountLink('sign-in-forgot', 'forgot', W.forgot, say, local), wordsOf('sign-in-or', say({ en: ' · ', nl: ' · ' })), accountLink('sign-in-sign-up', 'signUp', W.noAccount, say, local)])
            ])
          ], local)),
          props: links.props,
          slots: {},
          variants: {},
          defaults: links.defaults
        },
        local,
        classes: []
      }
    }
  },
  {
    name: 'sign-up',
    label: { en: 'Create account', nl: 'Account maken' },
    build: ({ say, label }) => {
      const local: Record<string, LocalStyle> = {}
      const links = accountLinks(['account', 'forgot'], label)
      return {
        input: {
          label: label({ en: 'Create account', nl: 'Account maken' }),
          tree: tree(accountIsland('sign-up', { opened: { type: 'text', initial: literal('') } }, READ_OPENED, [
            when('sign-up-unavailable', 'state.opened == \'unavailable\'', [accountParagraph('sign-up-unavailable-text', W.unavailable, say)]),
            // Opened from the confirmation email's link: the password chosen at sign-up confirms the address.
            ifElse('sign-up-confirm', 'state.opened == \'confirmLink\'', [
              accountHeading('sign-up-confirm-title', 'h2', W.confirmTitle, say),
              ifElse('sign-up-confirmed', 'state.status == \'confirmed\'', [
                accountStatus('sign-up-done', { confirmed: W.confirmed }, say, local),
                accountLink('sign-up-to-account', 'account', W.goToAccount, say, local)
              ], [
                accountParagraph('sign-up-confirm-help', W.confirmHelp, say),
                accountForm('sign-up-confirm', [accountField('sign-up-confirm', 'password', 'password', say, W.password, { autocomplete: 'current-password' }, local)], W.confirm, [{ action: 'account', step: 'confirm', status: 'status' }], say, local),
                accountStatus('sign-up-confirm', { sending: W.sending, wrong: W.confirmWrong, linkExpired: W.linkExpired, tooMany: W.tooMany, failed: W.failed }, say, local),
                accountLink('sign-up-not-yours', 'forgot', W.notYours, say, local)
              ])
            ], [
              ifElse('sign-up-in', 'state.opened == \'signedIn\'', [
                accountParagraph('sign-up-in-text', W.signedIn, say),
                accountLink('sign-up-in-account', 'account', W.goToAccount, say, local)
              ], [
                when('sign-up-new', 'state.opened != \'unavailable\'', [
                  accountHeading('sign-up-title', 'h2', W.signUp, say),
                  ifElse('sign-up-sent', 'state.status == \'checkEmail\'', [accountStatus('sign-up-sent', { checkEmail: W.checkEmail }, say, local)], [
                    accountForm('sign-up', [
                      accountField('sign-up', 'fullName', 'text', say, W.name, { autocomplete: 'name', maxlength: 120 }, local),
                      accountField('sign-up', 'email', 'email', say, W.email, { autocomplete: 'email' }, local),
                      accountField('sign-up', 'password', 'password', say, W.password, { autocomplete: 'new-password', minlength: 10 }, local, W.passwordHelp)
                    ], W.signUp, [{ action: 'account', step: 'signUp', status: 'status' }], say, local),
                    accountStatus('sign-up', { sending: W.sending, exists: W.exists, tooShort: W.tooShort, tooMany: W.tooMany, failed: W.failed, linkExpired: W.linkExpired }, say, local),
                    el('sign-up-links', 'p', [accountLink('sign-up-sign-in', 'account', W.haveAccount, say, local)])
                  ])
                ])
              ])
            ])
          ], local)),
          props: links.props,
          slots: {},
          variants: {},
          defaults: links.defaults
        },
        local,
        classes: []
      }
    }
  },
  {
    name: 'reset-password',
    label: { en: 'New password', nl: 'Nieuw wachtwoord' },
    build: ({ say, label }) => {
      const local: Record<string, LocalStyle> = {}
      const links = accountLinks(['account'], label)
      return {
        input: {
          label: label({ en: 'New password', nl: 'Nieuw wachtwoord' }),
          tree: tree(accountIsland('reset', { opened: { type: 'text', initial: literal('') } }, READ_OPENED, [
            when('reset-unavailable', 'state.opened == \'unavailable\'', [accountParagraph('reset-unavailable-text', W.unavailable, say)]),
            // Opened from the reset email's link: the new password; else, asking for that link.
            ifElse('reset-link', 'state.opened == \'resetLink\'', [
              accountHeading('reset-title', 'h2', W.newPassword, say),
              ifElse('reset-done', 'state.status == \'passwordChanged\'', [
                accountStatus('reset-done', { passwordChanged: W.passwordChanged }, say, local),
                accountLink('reset-sign-in', 'account', W.signIn, say, local)
              ], [
                accountForm('reset', [accountField('reset', 'password', 'password', say, W.newPassword, { autocomplete: 'new-password', minlength: 10 }, local, W.passwordHelp)], W.save, [{ action: 'account', step: 'resetPassword', status: 'status' }], say, local),
                accountStatus('reset', { sending: W.sending, linkExpired: W.linkExpired, tooMany: W.tooMany, failed: W.failed }, say, local)
              ])
            ], [
              when('reset-ask', 'state.opened != \'unavailable\'', [
                accountHeading('reset-ask-title', 'h2', W.forgot, say),
                ifElse('reset-sent', 'state.status == \'linkSent\'', [accountStatus('reset-sent', { linkSent: W.linkSent }, say, local)], [
                  accountParagraph('reset-ask-help', W.forgotHelp, say),
                  accountForm('reset-ask', [accountField('reset-ask', 'email', 'email', say, W.email, { autocomplete: 'email' }, local)], W.sendLink, [{ action: 'account', step: 'forgotPassword', status: 'status' }], say, local),
                  accountStatus('reset-ask', { sending: W.sending, tooMany: W.tooMany, failed: W.failed, linkExpired: W.linkExpired }, say, local)
                ]),
                el('reset-links', 'p', [accountLink('reset-back', 'account', W.backToSignIn, say, local)])
              ])
            ])
          ], local)),
          props: links.props,
          slots: {},
          variants: {},
          defaults: links.defaults
        },
        local,
        classes: []
      }
    }
  },
  {
    name: 'my-account',
    label: { en: 'My account', nl: 'Mijn account' },
    build: ({ say, label }) => {
      const local: Record<string, LocalStyle> = {}
      const links = accountLinks(['signedOut'], label)
      const buttonStyle = style({ 'justify-self': kw('start'), ...sides('padding', v('space-2'), v('space-4')), ...themeBorder(), ...radius(v('radius')), 'font-weight': num(600) })
      local['my-account-sign-out'] = buttonStyle
      local['my-account-download'] = buttonStyle
      local['my-account-delete'] = style({ ...stack('space-3'), ...sides('padding', v('space-4')), ...themeBorder(), ...radius(v('radius')) })
      return {
        input: {
          label: label({ en: 'My account', nl: 'Mijn account' }),
          tree: tree(accountIsland('my-account', { user: { type: 'account', initial: literal(null) } }, [{ action: 'account', step: 'session', status: 'status', user: 'user' }], [
            when('my-account-unavailable', 'state.status == \'unavailable\'', [accountParagraph('my-account-unavailable-text', W.unavailable, say)]),
            // Only for someone signed in: the account page shows Sign in beside it for everyone else.
            ifElse('my-account-in', '(state.user.email ?? \'\') != \'\'', [
              accountHeading('my-account-title', 'h2', W.myAccount, say),
              el('my-account-who', 'p', [
                wordsOf('my-account-who-text', say({ en: 'Signed in as ', nl: 'Ingelogd als ' })),
                el('my-account-name', 'strong', [show('my-account-name-text', 'state.user.name ?? \'\'')]),
                wordsOf('my-account-email-open', say({ en: ' (', nl: ' (' })),
                show('my-account-email-text', 'state.user.email ?? \'\''),
                wordsOf('my-account-email-close', say({ en: ')', nl: ')' }))
              ]),
              { ...el('my-account-sign-out', 'button', [wordsOf('my-account-sign-out-text', say(W.signOut))], { type: literal('button') }), events: [{ on: 'click', actions: [{ action: 'account', step: 'signOut', status: 'status', user: 'user' }, { action: 'navigate', to: bound('props.signedOut') }] }] } as TreeNode,
              el('my-account-data', 'p', [
                { ...el('my-account-download', 'button', [wordsOf('my-account-download-text', say(W.download))], { type: literal('button') }), events: [{ on: 'click', actions: [{ action: 'account', step: 'downloadData', status: 'status' }] }] } as TreeNode,
                el('my-account-download-help', 'small', [wordsOf('my-account-download-help-text', say(W.downloadHelp))])
              ]),
              el('my-account-delete', 'section', [
                accountHeading('my-account-delete-title', 'h3', W.deleteTitle, say),
                accountParagraph('my-account-delete-help', W.deleteHelp, say),
                accountForm('my-account-delete', [accountField('my-account-delete', 'password', 'password', say, W.password, { autocomplete: 'current-password' }, local)], W.delete, [{ action: 'account', step: 'deleteAccount', status: 'status', user: 'user' }], say, local, true)
              ]),
              accountStatus('my-account', { sending: W.sending, downloaded: W.downloaded, wrong: W.wrongPassword, tooMany: W.tooMany, failed: W.failed }, say, local)
            ], [accountStatus('my-account-after', { deleted: W.deleted }, say, local)])
          ], local)),
          props: links.props,
          slots: {},
          variants: {},
          defaults: links.defaults
        },
        local,
        classes: []
      }
    }
  },
]
