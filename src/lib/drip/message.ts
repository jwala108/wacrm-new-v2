import { contactVariableValue } from '@/lib/broadcast-variables'
import type { Answer } from '@/lib/meta-pages/lead'
import { isSendableMediaUrl } from '@/lib/storage/media-ref'
import { blankKind } from '@/lib/whatsapp/template-blanks'
import { extractTemplateVariables, extractVariableIndices } from '@/lib/whatsapp/template-validators'
import type { Contact, MessageTemplate } from '@/types'

/** Where the value for one blank of a template comes from. */
export interface DripVariable {
  type: 'static' | 'field' | 'custom_field' | 'follow_up_date' | 'answer'
  /** The text, the contact field, the custom field's id, or the question of a lead form. */
  value: string
}

/** A template and how to fill it. Stored as JSON, see migration 089. */
export interface DripMessage {
  template: string
  language: string
  variables: Record<string, DripVariable>
}

export type TemplateProblem = 'not_approved' | 'needs_header_text' | 'needs_media' | 'needs_button_value'

/** Why a template cannot be sent by itself, or null when it can. */
export function templateProblem(template: MessageTemplate): TemplateProblem | null {
  if (template.status !== 'APPROVED') return 'not_approved'
  if (template.header_type === 'text') {
    if (extractTemplateVariables(template.header_content ?? '').length > 0) return 'needs_header_text'
  } else if (template.header_type && !isSendableMediaUrl(template.header_media_url ?? '')) {
    return 'needs_media'
  }
  if (template.buttons?.some((b) => b.type === 'OTHER' || (b.type === 'URL' && extractVariableIndices(b.url).length > 0))) {
    return 'needs_button_value'
  }
  return null
}

/** The message for a freshly chosen template: a blank made with "+ Name" is
 *  the name, a person says what goes in the others. A template that never
 *  said what its blanks are starts with the name in the first. */
export function messageFor(template: MessageTemplate): DripMessage {
  return {
    template: template.name,
    language: template.language ?? 'en_US',
    variables: Object.fromEntries(
      extractTemplateVariables(template.body_text).map((key, i): [string, DripVariable] => [
        key,
        (blankKind(template, key) ?? (i === 0 && 'name')) === 'name' ? { type: 'field', value: 'name' } : { type: 'static', value: '' },
      ]),
    ),
  }
}

export function findTemplate(
  templates: MessageTemplate[],
  message: DripMessage | null | undefined,
): MessageTemplate | undefined {
  return message
    ? templates.find((t) => t.name === message.template && (t.language ?? 'en_US') === message.language)
    : undefined
}

/** Blanks of the template that nothing fills yet. */
export function emptyBlanks(template: MessageTemplate, message: DripMessage): string[] {
  return extractTemplateVariables(template.body_text).filter((key) => {
    const variable = message.variables[key]
    return !variable || (variable.type !== 'follow_up_date' && !variable.value.trim())
  })
}

export interface FillContext {
  contact: Pick<Contact, 'name' | 'phone' | 'email' | 'company'>
  customValues?: Map<string, string>
  /** The chosen day, already written out. */
  followUpDate?: string
  answers?: Answer[]
}

/** The value for one blank, or '' when this person has none. */
export function variableValue(variable: DripVariable | undefined, context: FillContext): string {
  if (!variable) return ''
  const value = {
    static: () => variable.value,
    field: () => contactVariableValue(context.contact, variable.value),
    custom_field: () => context.customValues?.get(variable.value),
    follow_up_date: () => context.followUpDate,
    // A choice is written as "salaried_person".
    answer: () => context.answers?.find((a) => a.name === variable.value)?.value.replaceAll('_', ' '),
  }[variable.type]?.()
  return value?.trim() ?? ''
}

/** Values in the order the template wants them; `missing` lists empty ones. */
export function fillBlanks(
  bodyText: string,
  message: DripMessage,
  context: FillContext,
): { params: string[]; missing: string[] } {
  const keys = extractTemplateVariables(bodyText)
  const params = keys.map((key) => variableValue(message.variables?.[key], context))
  return { params, missing: keys.filter((_, i) => !params[i]) }
}
