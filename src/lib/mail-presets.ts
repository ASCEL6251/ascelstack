/**
 * Ready-made emails for the inbox's compose window. Picking one fills in the subject and message; words in
 * [square brackets] are for the sender to replace before sending. Written in plain text: the branded layout
 * (lib/server/mail-layout.ts) turns "Label: value" lines into a details table and a link on its own line into a
 * button. Keep them free of emojis.
 */
export type MailPreset = { id: string; group: string; label: string; subject: string; text: string };

const SIGN = 'Regards,\nAscelStack Support\nsupport@ascelstack.com';
const t = (...parts: string[]) => [...parts, SIGN].join('\n\n');

export const MAIL_PRESETS: MailPreset[] = [
  // Agreements
  {
    id: 'agreement-ready', group: 'Agreements', label: 'Agreement ready to sign',
    subject: 'Your agreement [Agreement number] is ready to sign',
    text: t('Hello [Client name],',
      'Please find attached the Professional Service Agreement [Agreement number] for [Project name]. It sets out the scope of work, timeline, payment terms and the commitments on both sides.',
      'Agreement: [Agreement number]\nProject: [Project name]\nTotal: [Amount]\nValid until: [Date]',
      'You can review and sign it online here:\nhttps://ascelstack.com/agreements/[Agreement link code]',
      'If you would like any changes before signing, just reply to this email and we will send a revised version.'),
  },
  {
    id: 'agreement-reminder', group: 'Agreements', label: 'Reminder to sign',
    subject: 'Reminder: agreement [Agreement number] is waiting for your signature',
    text: t('Hello [Client name],',
      'A quick reminder that the agreement for [Project name] is still waiting for your signature. Once it is signed, we can schedule the work and begin.',
      'You can review and sign it here:\nhttps://ascelstack.com/agreements/[Agreement link code]',
      'If anything in the agreement needs another look, reply to this email and we will help.'),
  },
  {
    id: 'agreement-signed', group: 'Agreements', label: 'Agreement signed and in force',
    subject: '[Agreement number] is signed and in force',
    text: t('Hello [Client name],',
      'Thank you. The agreement for [Project name] has now been signed by both parties and is in force. The signed copy is attached for your records.',
      'Agreement: [Agreement number]\nTotal: [Amount]\nAdvance due: [Advance amount]',
      'Next steps:\nOnce the advance is received, our team will share a kickoff plan and the first milestone dates.',
      'Reply to this email if you need our payment details.'),
  },
  {
    id: 'agreement-cancelled', group: 'Agreements', label: 'Agreement cancelled',
    subject: '[Agreement number] has been cancelled',
    text: t('Hello [Client name],',
      'This is to let you know that agreement [Agreement number] for [Project name] has been cancelled.',
      'Reason: [Reason]',
      'The agreement and its history remain available in your dashboard:\nhttps://ascelstack.com/dashboard',
      'If you believe this is a mistake or would like to discuss it, reply to this email.'),
  },
  {
    id: 'agreement-expired', group: 'Agreements', label: 'Agreement expired',
    subject: '[Agreement number] has expired',
    text: t('Hello [Client name],',
      'The agreement [Agreement number] for [Project name] has expired because [Reason].',
      'If you would still like to go ahead, reply to this email and we will prepare a fresh agreement with updated dates.'),
  },

  // Payments
  {
    id: 'payment-full', group: 'Payments', label: 'Payment received in full',
    subject: 'Payment received in full for [Agreement number]',
    text: t('Hello [Client name],',
      'We have received your payment for [Project name]. Your account is now paid in full. Thank you.',
      'Amount received: [Amount]\nPayment date: [Date]\nReference: [Payment reference]',
      'A copy of the signed agreement is attached for your records.'),
  },
  {
    id: 'payment-part', group: 'Payments', label: 'Part payment received',
    subject: 'Payment received for [Agreement number]',
    text: t('Hello [Client name],',
      'Thank you. We have received your payment towards [Project name].',
      'Amount received: [Amount]\nReceived so far: [Total received]\nOutstanding: [Outstanding amount]\nNext due date: [Date]',
      'You can see the full payment history in your dashboard:\nhttps://ascelstack.com/dashboard'),
  },
  {
    id: 'payment-reminder', group: 'Payments', label: 'Payment reminder',
    subject: 'Payment reminder for [Agreement number]',
    text: t('Hello [Client name],',
      'This is a friendly reminder that a payment for [Project name] is due.',
      'Amount due: [Amount]\nDue date: [Date]\nAgreement: [Agreement number]',
      'If you have already paid, please reply with the payment reference and we will update our records. If you need our bank or UPI details, just reply to this email.'),
  },
  {
    id: 'payment-refund', group: 'Payments', label: 'Refund issued',
    subject: 'Refund issued for [Request number]',
    text: t('Hello [Client name],',
      'We have issued a refund for [Project name]. It may take 5 to 7 working days to reach your account, depending on your bank.',
      'Refund amount: [Amount]\nRefund date: [Date]\nReference: [Refund reference]'),
  },

  // Requests
  {
    id: 'request-received', group: 'Requests', label: 'Request received',
    subject: 'We have received your request [Request number]',
    text: t('Hello [Client name],',
      'Thank you for choosing AscelStack. We have received your request for [Project name] and our team is reviewing it.',
      'Request: [Request number]\nStatus: Under review',
      'We usually reply within one working day with questions or an estimate. You can follow the progress here:\nhttps://ascelstack.com/dashboard'),
  },
  {
    id: 'quotation-ready', group: 'Requests', label: 'Quotation ready',
    subject: 'Your quotation for [Request number] is ready',
    text: t('Hello [Client name],',
      'Your quotation for [Project name] is ready for review.',
      'Request: [Request number]\nQuoted amount: [Amount]\nEstimated timeline: [Timeline]',
      'You can review and approve it in your dashboard:\nhttps://ascelstack.com/dashboard',
      'If you would like to adjust the scope or budget, reply to this email and we will revise it.'),
  },
  {
    id: 'request-approved', group: 'Requests', label: 'Request approved',
    subject: 'Your request [Request number] is approved',
    text: t('Hello [Client name],',
      'Good news: your request for [Project name] has been approved. We will send the service agreement for your signature shortly.',
      'Request: [Request number]\nStatus: Approved'),
  },
  {
    id: 'request-hold', group: 'Requests', label: 'Request on hold',
    subject: 'Your request [Request number] is on hold',
    text: t('Hello [Client name],',
      'Your request for [Project name] is on hold for now because [Reason].',
      'We will get back to you as soon as we can continue. If you have any questions in the meantime, reply to this email.'),
  },
  {
    id: 'request-cancelled', group: 'Requests', label: 'Request cancelled',
    subject: 'Your request [Request number] has been cancelled',
    text: t('Hello [Client name],',
      'This is to confirm that your request [Request number] for [Project name] has been cancelled.',
      'Reason: [Reason]',
      'If this was not expected or you would like to start again, reply to this email and we will help.'),
  },
  {
    id: 'project-completed', group: 'Requests', label: 'Project completed',
    subject: 'Your project [Project name] is complete',
    text: t('Hello [Client name],',
      'We are pleased to let you know that [Project name] has been completed and delivered.',
      'Delivered:\n[What was delivered]',
      'Thank you for working with us. If you need changes, support or the next phase, just reply to this email.'),
  },

  // General
  {
    id: 'general-followup', group: 'General', label: 'Follow-up',
    subject: 'Following up on [Topic]',
    text: t('Hello [Name],',
      'I am following up on [Topic]. [Your message]',
      'Please let us know if you have any questions.'),
  },
];
