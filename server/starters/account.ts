import { t, bound, el, formula, kw, literal, num, radius, rem, row, show, sides, stack, style, tree, v, when, words, themeBorder } from '../../sdk/index.ts'
import type { Declarations, LocalStyle } from '@shadestack/styles'
import type { TreeNode } from '@shadestack/tree'
import { type BuildContext, type Starter, type Words, button, statusTexts, text } from './helpers.ts'

// ─── the account starters (layout plan step 2) ───────────────────────────────────────────────────────────────────

/** What the account starters say, as SHADE's account page said it. */
const ACCOUNT_WORDS = {
  unavailable: t('starters.account.words.unavailable'),
  signIn: t('starters.account.words.signIn'),
  signUp: t('starters.account.words.signUp'),
  name: t('starters.account.words.name'),
  email: t('starters.account.words.email'),
  password: t('starters.account.words.password'),
  newPassword: t('starters.account.words.newPassword'),
  passwordHelp: t('starters.account.words.passwordHelp'),
  forgot: t('starters.account.words.forgot'),
  forgotHelp: t('starters.account.words.forgotHelp'),
  sendLink: t('starters.account.words.sendLink'),
  backToSignIn: t('starters.account.words.backToSignIn'),
  haveAccount: t('starters.account.words.haveAccount'),
  noAccount: t('starters.account.words.noAccount'),
  save: t('starters.account.words.save'),
  myAccount: t('starters.account.words.myAccount'),
  goToAccount: t('starters.account.words.goToAccount'),
  signedIn: t('starters.account.words.signedIn'),
  signOut: t('starters.account.words.signOut'),
  signedInAs: t('starters.account.words.signedInAs'),
  deleteTitle: t('starters.account.words.deleteTitle'),
  deleteHelp: t('starters.account.words.deleteHelp'),
  delete: t('starters.account.words.delete'),
  download: t('starters.account.words.download'),
  downloadHelp: t('starters.account.words.downloadHelp'),
  confirmTitle: t('starters.account.words.confirmTitle'),
  confirmHelp: t('starters.account.words.confirmHelp'),
  confirm: t('starters.account.words.confirm'),
  notYours: t('starters.account.words.notYours'),
  sending: t('starters.account.words.sending'),
  checkEmail: t('starters.account.words.checkEmail'),
  notConfirmed: t('starters.account.words.notConfirmed'),
  wrong: t('starters.account.words.wrong'),
  wrongPassword: t('starters.account.words.wrongPassword'),
  confirmWrong: t('starters.account.words.confirmWrong'),
  exists: t('starters.account.words.exists'),
  tooShort: t('starters.account.words.tooShort'),
  linkSent: t('starters.account.words.linkSent'),
  passwordChanged: t('starters.account.words.passwordChanged'),
  linkExpired: t('starters.account.words.linkExpired'),
  confirmed: t('starters.account.words.confirmed'),
  deleted: t('starters.account.words.deleted'),
  downloaded: t('starters.account.words.downloaded'),
  tooMany: t('starters.account.words.tooMany'),
  failed: t('starters.account.words.failed')
} as const satisfies Record<string, Words>

/** The pages the account starters link to, as link properties an editor sets: where each part of the account is. */
const ACCOUNT_PAGES = {
  account: { label: t('starters.account.pages.account'), url: '/account' },
  signUp: { label: t('starters.account.pages.signUp'), url: '/sign-up' },
  forgot: { label: t('starters.account.pages.forgot'), url: '/reset-password' },
  signedOut: { label: t('starters.account.pages.signedOut'), url: '/account' }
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

/** An account starter's island: reads the account on load (into `status`, and `account` when it keeps who is signed in). */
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
    label: t('starters.account.label'),
    build: ({ say, label }) => {
      const row: Declarations = { 'display': kw('flex'), 'flex-wrap': kw('wrap'), 'align-items': kw('center'), 'justify-content': kw('space-between'), 'row-gap': v('space-3'), 'column-gap': v('space-3') }
      return {
        input: {
          label: label(t('starters.account.label')),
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
            greeting: text(label(t('starters.account.greeting-before-their-name')), { required: true }),
            accountLabel: text(label(t('starters.account.link-to-the-account')), { required: true }),
            signedOut: text(label(t('starters.account.text-for-everyone-else')), { required: true }),
            signInLabel: text(label(t('starters.account.link-to-sign-in')), { required: true }),
            account: { type: 'link', label: label(t('starters.account.the-account-page')) }
          },
          slots: {},
          variants: {},
          defaults: {
            greeting: say(t('starters.account.welcome-back')),
            accountLabel: say(t('starters.account.my-account')),
            signedOut: say(t('starters.account.have-an-account-sign-in-to-see-your')),
            signInLabel: say(t('starters.account.sign-in')),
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
    label: t('starters.sign-in.label'),
    build: ({ say, label }) => {
      const local: Record<string, LocalStyle> = {}
      const links = accountLinks(['account', 'signUp', 'forgot'], label)
      return {
        input: {
          label: label(t('starters.sign-in.label')),
          tree: tree(accountIsland('sign-in', { account: { type: 'account', initial: literal(null) } }, [{ action: 'account', step: 'session', status: 'status', account: 'account' }], [
            when('sign-in-unavailable', 'state.status == \'unavailable\'', [accountParagraph('sign-in-unavailable-text', W.unavailable, say)]),
            // Only for someone signed out: the account page shows this beside My account, which shows the rest.
            when('sign-in-out', '(state.account.email ?? \'\') == \'\' && state.status != \'unavailable\'', [
              accountHeading('sign-in-title', 'h2', W.signIn, say),
              accountForm('sign-in', [
                accountField('sign-in', 'email', 'email', say, W.email, { autocomplete: 'email' }, local),
                accountField('sign-in', 'password', 'password', say, W.password, { autocomplete: 'current-password' }, local)
              ], W.signIn, [{ action: 'account', step: 'signIn', status: 'status', account: 'account' }, { action: 'navigate', to: bound('props.account') }], say, local),
              accountStatus('sign-in', { sending: W.sending, wrong: W.wrong, notConfirmed: W.notConfirmed, tooMany: W.tooMany, failed: W.failed, linkExpired: W.linkExpired }, say, local),
              el('sign-in-links', 'p', [accountLink('sign-in-forgot', 'forgot', W.forgot, say, local), wordsOf('sign-in-or', say(t('starters.sign-in.text'))), accountLink('sign-in-sign-up', 'signUp', W.noAccount, say, local)])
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
    label: t('starters.sign-up.label'),
    build: ({ say, label }) => {
      const local: Record<string, LocalStyle> = {}
      const links = accountLinks(['account', 'forgot'], label)
      return {
        input: {
          label: label(t('starters.sign-up.label')),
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
    label: t('starters.reset-password.label'),
    build: ({ say, label }) => {
      const local: Record<string, LocalStyle> = {}
      const links = accountLinks(['account'], label)
      return {
        input: {
          label: label(t('starters.reset-password.label')),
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
    label: t('starters.my-account.label'),
    build: ({ say, label }) => {
      const local: Record<string, LocalStyle> = {}
      const links = accountLinks(['signedOut'], label)
      const buttonStyle = style({ 'justify-self': kw('start'), ...sides('padding', v('space-2'), v('space-4')), ...themeBorder(), ...radius(v('radius')), 'font-weight': num(600) })
      local['my-account-sign-out'] = buttonStyle
      local['my-account-download'] = buttonStyle
      local['my-account-delete'] = style({ ...stack('space-3'), ...sides('padding', v('space-4')), ...themeBorder(), ...radius(v('radius')) })
      return {
        input: {
          label: label(t('starters.my-account.label')),
          tree: tree(accountIsland('my-account', { account: { type: 'account', initial: literal(null) } }, [{ action: 'account', step: 'session', status: 'status', account: 'account' }], [
            when('my-account-unavailable', 'state.status == \'unavailable\'', [accountParagraph('my-account-unavailable-text', W.unavailable, say)]),
            // Only for someone signed in: the account page shows Sign in beside it for everyone else.
            ifElse('my-account-in', '(state.account.email ?? \'\') != \'\'', [
              accountHeading('my-account-title', 'h2', W.myAccount, say),
              el('my-account-who', 'p', [
                wordsOf('my-account-who-text', say(t('starters.my-account.signed-in-as'))),
                el('my-account-name', 'strong', [show('my-account-name-text', 'state.account.name ?? \'\'')]),
                wordsOf('my-account-email-open', say(t('starters.my-account.text'))),
                show('my-account-email-text', 'state.account.email ?? \'\''),
                wordsOf('my-account-email-close', say(t('starters.my-account.text-2')))
              ]),
              { ...el('my-account-sign-out', 'button', [wordsOf('my-account-sign-out-text', say(W.signOut))], { type: literal('button') }), events: [{ on: 'click', actions: [{ action: 'account', step: 'signOut', status: 'status', account: 'account' }, { action: 'navigate', to: bound('props.signedOut') }] }] } as TreeNode,
              el('my-account-data', 'p', [
                { ...el('my-account-download', 'button', [wordsOf('my-account-download-text', say(W.download))], { type: literal('button') }), events: [{ on: 'click', actions: [{ action: 'account', step: 'downloadData', status: 'status' }] }] } as TreeNode,
                el('my-account-download-help', 'small', [wordsOf('my-account-download-help-text', say(W.downloadHelp))])
              ]),
              el('my-account-delete', 'section', [
                accountHeading('my-account-delete-title', 'h3', W.deleteTitle, say),
                accountParagraph('my-account-delete-help', W.deleteHelp, say),
                accountForm('my-account-delete', [accountField('my-account-delete', 'password', 'password', say, W.password, { autocomplete: 'current-password' }, local)], W.delete, [{ action: 'account', step: 'deleteAccount', status: 'status', account: 'account' }], say, local, true)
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
