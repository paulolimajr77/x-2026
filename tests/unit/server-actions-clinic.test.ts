// Guarda contra gravar na clínica errada (duas abas, duas clínicas).
//
// 1. Varre todos os arquivos 'use server': nenhum obtém a clínica ativa por conta própria e todo
//    arquivo (e toda ação exportada) está na tabela de protegidas ou na lista de exceções, com o
//    motivo. Ação nova que não entrar numa das duas faz o teste falhar.
// 2. Ação protegida com clínica ativa B e tela da A (ou sem clínica): recusada antes do banco.
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'
import * as account from '@/lib/account/actions'
import * as agendaBulk from '@/lib/agenda/bulk-actions'
import * as agendaEdit from '@/lib/agenda/edit-actions'
import * as agendaPanel from '@/lib/agenda/panel-actions'
import * as agendaSale from '@/lib/agenda/sale-link-actions'
import * as agendaSchedule from '@/lib/agenda/schedule-actions'
import * as agendaView from '@/lib/agenda/view-actions'
import * as ai from '@/lib/ai/actions'
import * as agents from '@/lib/ai/agents/actions'
import * as blocks from '@/lib/agenda/block-actions'
import * as channels from '@/lib/channels/actions'
import * as contacts from '@/lib/contacts/actions'
import * as protection from '@/lib/channels/protection-actions'
import * as statusReasons from '@/lib/agenda/status-reasons'
import { saveAppearance } from '@/lib/appearance/actions'
import * as clinic from '@/lib/clinic/actions'
import * as hours from '@/lib/clinic/hours-actions'
import * as payments from '@/lib/clinic/payment-actions'
import * as professionalHours from '@/lib/clinic/professional-hours-actions'
import * as finance from '@/lib/finance/actions'
import * as entryPanel from '@/lib/finance/entry-panel-actions'
import * as home from '@/lib/home/actions'
import * as importing from '@/lib/import/actions'
import * as inbox from '@/lib/inbox/actions'
import * as knowledge from '@/lib/knowledge/actions'
import * as notifications from '@/lib/notifications/actions'
import * as patients from '@/lib/patients/actions'
import * as intake from '@/lib/patients/intake-actions'
import * as returns from '@/lib/patients/return-actions'
import * as roles from '@/lib/roles/actions'
import * as rooms from '@/lib/rooms-actions'
import * as sales from '@/lib/sales/actions'
import * as salesList from '@/lib/sales/list-actions'
import * as services from '@/lib/services/actions'
import * as team from '@/lib/team/actions'

const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'

const spies = vi.hoisted(() => ({
  audited: vi.fn(async () => null),
  admin: vi.fn(),
  permission: vi.fn(async () => ({ allowed: true, scope: 'team' })),
  revalidate: vi.fn(),
}))
const orgB = vi.hoisted(() => ({
  id: 'b0000000-0000-4000-8000-00000000000b',
  name: 'Clínica B',
  country: 'PT',
  currency: 'EUR',
  locale: 'pt-PT',
  timezone: 'Europe/Lisbon',
}))
vi.mock('@/lib/tenancy/active-org', () => ({ getActiveOrg: async () => orgB }))
vi.mock('@/lib/auth/guards', () => ({
  getActiveOrg: async () => orgB,
  checkPermission: spies.permission,
}))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: spies.audited,
  createSupabaseServerClient: vi.fn(),
  createSupabaseEphemeralClient: vi.fn(),
  getSessionUser: async () => ({ id: 'c0000000-0000-4000-8000-00000000000c' }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: spies.admin }))
vi.mock('next/cache', () => ({ revalidatePath: spies.revalidate }))
vi.mock('next/headers', () => ({ cookies: vi.fn(), headers: vi.fn() }))

type Result = { ok?: boolean; error?: string | null }
type Call = (rendered: never) => Promise<Result>

const form = (values: Record<string, string> = {}) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}
const appearanceForm = () =>
  form({
    theme: 'dark',
    accent: '#0A6E78',
    font_size: 'default',
    border_width: 'thin',
    radius: 'soft',
  })
const roomForm = () => form({ name: 'Sala', capacity_mode: 'unlimited', icon: 'default' })
const ANY = {} as never

const PROTECTED: Record<string, Record<string, Call>> = {
  'lib/account/actions.ts': {
    saveMyMembershipPrefs: (o) =>
      account.saveMyMembershipPrefs(o, ID, ANY, form({ agendaColor: 'blue' })),
  },
  'lib/agenda/bulk-actions.ts': {
    bulkUpdateAppointments: (o) =>
      agendaBulk.bulkUpdateAppointments(o, {
        action: 'delete',
        items: [{ id: ID, seenUpdatedAt: '2027-03-01T09:00:00.123456+00:00' }],
      }),
    getFollowingAppointments: (o) => agendaBulk.getFollowingAppointments(o, ID),
    cancelFollowingAppointments: (o) =>
      agendaBulk.cancelFollowingAppointments(o, ID, '2027-03-01T09:00:00.123456+00:00', {
        reasonId: ID,
        note: '',
      }),
    shiftFollowingAppointments: (o) =>
      agendaBulk.shiftFollowingAppointments(o, ID, '2027-03-01T09:00:00.123456+00:00', {
        time: '10:00',
      }),
    checkFollowingShift: (o) => agendaBulk.checkFollowingShift(o, ID, { time: '10:00' }),
    getSaleFutureAppointments: (o) => agendaBulk.getSaleFutureAppointments(o, ID),
    removeSaleFutureAppointments: (o) => agendaBulk.removeSaleFutureAppointments(o, ID),
  },
  'lib/agenda/edit-actions.ts': {
    updateAppointment: (o) => agendaEdit.updateAppointment(o, ID, ANY, form()),
    moveAppointment: (o) => agendaEdit.moveAppointment(o, ID, ANY),
  },
  'lib/agenda/panel-actions.ts': {
    getAppointmentDetail: (o) => agendaPanel.getAppointmentDetail(o, ID),
    setAppointmentStatus: (o) => agendaPanel.setAppointmentStatus(o, ID, 'done'),
    changeAppointmentStatusReason: (o) =>
      agendaPanel.changeAppointmentStatusReason(o, { appointmentId: ID, reasonId: ID, note: '' }),
    setAppointmentSalesOwner: (o) => agendaPanel.setAppointmentSalesOwner(o, ID, ANY, null),
    deleteAppointment: (o) => agendaPanel.deleteAppointment(o, ID, ANY),
    confirmWithoutPayment: (o) =>
      agendaPanel.confirmWithoutPayment(o, ID, ANY, 'Combinado com a gerência'),
  },
  'lib/agenda/sale-link-actions.ts': {
    getAppointmentSaleOptions: (o) => agendaSale.getAppointmentSaleOptions(o, ID),
    moveAppointmentToSale: (o) => agendaSale.moveAppointmentToSale(o, ID, ID, ANY),
  },
  'lib/agenda/schedule-actions.ts': {
    createAppointment: (o) => agendaSchedule.createAppointment(o, ANY, form()),
    getChargeOptions: (o) => agendaSchedule.getChargeOptions(o, ANY),
    getRoomOccupancy: (o) => agendaSchedule.getRoomOccupancy(o, ANY),
  },
  'lib/agenda/view-actions.ts': {
    setDefaultAgendaView: (o) => agendaView.setDefaultAgendaView(o, ID, 'week'),
  },
  'lib/agenda/status-reasons.ts': {
    listStatusReasons: (o) => statusReasons.listStatusReasons(o),
    addStatusReason: (o) => statusReasons.addStatusReason(o, ANY),
    renameStatusReason: (o) => statusReasons.renameStatusReason(o, ID, 'Chuva'),
    setStatusReasonApplies: (o) => statusReasons.setStatusReasonApplies(o, ID, true, false),
    setStatusReasonActive: (o) => statusReasons.setStatusReasonActive(o, ID, false),
    moveStatusReason: (o) => statusReasons.moveStatusReason(o, ID, 'up'),
  },
  'lib/agenda/block-actions.ts': {
    createBlocks: (o) => blocks.createBlocks(o, ANY, form()),
    updateBlock: (o) => blocks.updateBlock(o, ID, ANY, form()),
    deleteBlock: (o) => blocks.deleteBlock(o, ID, 'one'),
  },
  'lib/ai/agents/actions.ts': {
    createAgent: (o) => agents.createAgent(o, { name: 'Receção', purpose: 'reception' }),
    renameAgent: (o) => agents.renameAgent(o, ID, 'Receção'),
    setAgentMode: (o) => agents.setAgentMode(o, ID, 'automatic'),
    setAgentPaused: (o) => agents.setAgentPaused(o, ID, true),
    archiveAgent: (o) => agents.archiveAgent(o, ID),
    duplicateAgent: (o) => agents.duplicateAgent(o, ID),
    saveAgentDraft: (o) =>
      agents.saveAgentDraft(
        o,
        ID,
        null,
        {
          displayName: 'Sofia',
          systemPrompt: 'Responde com simpatia.',
          model: null,
          channelIds: [],
          knowledgeScope: 'off',
          knowledgeSourceIds: [],
          knowledgeRequired: true,
          toolIds: ['handoff_to_human', 'send_message'],
          triggerConfig: {},
          settings: {},
        },
        null,
      ),
    publishAgent: (o) => agents.publishAgent(o, ID, ID, '', null),
    revertAgent: (o) => agents.revertAgent(o, ID, ID, ''),
    setAgentPriority: (o) => agents.setAgentPriority(o, ID, 100),
    setAgentClinicKey: (o) => agents.setAgentClinicKey(o, ID, 'charge_on_booking', true),
    setDisclosureText: (o) => agents.setDisclosureText(o, 'Sou a assistente virtual da clínica.'),
    setPromiseLimits: (o) => agents.setPromiseLimits(o, 10, 5000),
    setGuardrailLayer: (o) => agents.setGuardrailLayer(o, 'jailbreak', false),
  },
  'lib/knowledge/actions.ts': {
    loadKnowledge: (o) => knowledge.loadKnowledge(o, false),
    createTextMaterial: (o) =>
      knowledge.createTextMaterial(o, { name: 'Estacionamento', text: 'Há vagas.' }),
    readTextMaterial: (o) => knowledge.readTextMaterial(o, ID),
    saveTextMaterial: (o) =>
      knowledge.saveTextMaterial(o, ID, { text: 'Novo' }, '2027-03-01T09:00:00Z'),
    renameMaterial: (o) => knowledge.renameMaterial(o, ID, 'Novo nome'),
    archiveMaterial: (o) => knowledge.archiveMaterial(o, ID),
    restoreMaterial: (o) => knowledge.restoreMaterial(o, ID),
    reindexMaterial: (o) => knowledge.reindexMaterial(o, ID),
    listMaterialChunks: (o) => knowledge.listMaterialChunks(o, ID),
    testKnowledgeSearch: (o) => knowledge.testKnowledgeSearch(o, 'onde estacionar'),
  },
  'lib/inbox/actions.ts': {
    loadInbox: (o) => inbox.loadInbox(o, { filter: 'all', channelId: null, search: '' }),
    pollInbox: (o) => inbox.pollInbox(o, null),
    loadOlderMessages: (o) => inbox.loadOlderMessages(o, ID, '2027-03-01T09:00:00Z'),
    replyInConversation: (o) => inbox.replyInConversation(o, ID, 'Olá', ID),
    retryMessage: (o) => inbox.retryMessage(o, ID),
    markConversationRead: (o) => inbox.markConversationRead(o, ID),
    assignConversation: (o) => inbox.assignConversation(o, ID, ID, null),
    pauseAi: (o) => inbox.pauseAi(o, ID, 30),
    resumeAi: (o) => inbox.resumeAi(o, ID),
    setContactInternal: (o) => inbox.setContactInternal(o, ID, true),
    setConversationStatus: (o) => inbox.setConversationStatus(o, ID, 'closed', false),
    saveChannelResponsibles: (o) => inbox.saveChannelResponsibles(o, ID, [ID]),
    saveServiceSettings: (o) => inbox.saveServiceSettings(o, true, 30),
  },
  'lib/contacts/actions.ts': {
    setConversationSubject: (o) => contacts.setConversationSubject(o, ID, ID),
    linkContactPatient: (o) => contacts.linkContactPatient(o, ID, ID),
    unlinkContactPatient: (o) => contacts.unlinkContactPatient(o, ID, ID),
  },
  'lib/ai/actions.ts': {
    saveAiCredential: (o) =>
      ai.saveAiCredential(
        o,
        ANY,
        form({
          id: '',
          label: 'Principal',
          provider: 'openai',
          apiKey: 'chave-ok-1234567890',
          baseUrl: '',
          terms: 'on',
        }),
      ),
    setAiCredentialEnabled: (o) => ai.setAiCredentialEnabled(o, ID, true),
    deleteAiCredential: (o) => ai.deleteAiCredential(o, ID),
    testAiCredential: (o) => ai.testAiCredential(o, ID),
    setAiDefaultModel: (o) =>
      ai.setAiDefaultModel(o, ANY, form({ credentialId: ID, model: 'modelo-teste' })),
    setAiPointModel: (o) =>
      ai.setAiPointModel(
        o,
        ANY,
        form({ point: 'agent_turn', credentialId: ID, model: 'modelo-teste' }),
      ),
    resetAiPointModel: (o) => ai.resetAiPointModel(o, 'agent_turn'),
    setAiOwnKeysFirst: (o) => ai.setAiOwnKeysFirst(o, true),
    testAiReply: (o) => ai.testAiReply(o),
  },
  'lib/channels/actions.ts': {
    connectWhatsApp: (o) => channels.connectWhatsApp(o, { name: 'Recepção', riskAccepted: true }),
    getConnectionState: (o) => channels.getConnectionState(o, ID),
    requestPairingCode: (o) => channels.requestPairingCode(o, ID, '+351910000001'),
    renameChannel: (o) => channels.renameChannel(o, ID, 'Balcão'),
    reconnectChannel: (o) => channels.reconnectChannel(o, ID),
    disconnectChannel: (o) => channels.disconnectChannel(o, ID),
    setChannelPaused: (o) => channels.setChannelPaused(o, ID, true),
    reenableChannel: (o) => channels.reenableChannel(o, ID, { riskAccepted: true }),
  },
  'lib/channels/protection-actions.ts': {
    saveChannelProtection: (o) => protection.saveChannelProtection(o, ID, {}),
    scheduleChannelPause: (o) =>
      protection.scheduleChannelPause(o, '2030-06-10T09:00', '2030-06-10T18:00'),
    cancelChannelPause: (o) => protection.cancelChannelPause(o, ID),
  },
  'lib/appearance/actions.ts': {
    saveAppearance: (o) => saveAppearance(o, ANY, appearanceForm()),
  },
  'lib/clinic/actions.ts': {
    saveIdentification: (o) => clinic.saveIdentification(o, ANY, form({ account_type: 'company' })),
    saveLegalRep: (o) => clinic.saveLegalRep(o, ANY, form()),
    saveContact: (o) => clinic.saveContact(o, ANY, form()),
    saveSocial: (o) => clinic.saveSocial(o, ANY, form()),
    saveAddress: (o) => clinic.saveAddress(o, ANY, form()),
    saveSegments: (o) => clinic.saveSegments(o, ANY, form()),
  },
  'lib/clinic/professional-hours-actions.ts': {
    saveProfessionalHours: (o) => professionalHours.saveProfessionalHours(o, ID, ANY, form()),
    clearProfessionalHours: (o) => professionalHours.clearProfessionalHours(o, ID),
  },
  'lib/clinic/hours-actions.ts': {
    saveBusinessHours: (o) => hours.saveBusinessHours(o, ANY, form()),
    confirmBusinessHours: (o) => hours.confirmBusinessHours(o),
    setCancelDeadline: (o) => hours.setCancelDeadline(o, 24),
    setBookingPayment: (o) =>
      hours.setBookingPayment(o, { mode: 'off', percent: null, holdMinutes: 120, forfeit: 'full' }),
    addCustomHoliday: (o) =>
      hours.addCustomHoliday(o, ANY, form({ name: 'Dia da casa', day: '3', month: '5' })),
    deleteCustomHoliday: (o) => hours.deleteCustomHoliday(o, ID),
    setNationalHolidayOff: (o) => hours.setNationalHolidayOff(o, 'new_year', true),
    setSuggestedHolidayOn: (o) => hours.setSuggestedHolidayOn(o, 'carnival', true),
  },
  'lib/clinic/payment-actions.ts': {
    setPaymentMethodAccepted: (o) => payments.setPaymentMethodAccepted(o, 'mbway', false),
    createPaymentMethod: (o) => payments.createPaymentMethod(o, 'Cheque'),
    renamePaymentMethod: (o) => payments.renamePaymentMethod(o, 'mbway', 'MB'),
    setEntryReopenDays: (o) => payments.setEntryReopenDays(o, 30),
  },
  'lib/finance/entry-panel-actions.ts': {
    getEntryPanelData: (o) => entryPanel.getEntryPanelData(o, ID),
  },
  'lib/home/actions.ts': {
    skipSetupGuide: (o) => home.skipSetupGuide(o),
    skipImportStep: (o) => home.skipImportStep(o),
  },
  'lib/finance/actions.ts': {
    createEntry: (o) => finance.createEntry(o, 'expense', ANY, form()),
    updateEntry: (o) => finance.updateEntry(o, ID, ANY, form()),
    deleteEntry: (o) => finance.deleteEntry(o, ID),
    markEntryPaid: (o) => finance.markEntryPaid(o, ID, ANY, form()),
    addCategory: (o) => finance.addCategory(o, 'income', ANY, form({ name: 'Aulas' })),
    renameCategory: (o) => finance.renameCategory(o, ID, ANY, form({ name: 'Cursos' })),
    setCategoryArchived: (o) => finance.setCategoryArchived(o, ID, true),
    reopenEntry: (o) =>
      finance.reopenEntry(o, ID, '2027-03-10T10:00:00.000000+00:00', 'Valor errado'),
    getEntryContact: (o) => finance.getEntryContact(o, ID),
    getReceipt: (o) => finance.getReceipt(o, ID),
    getSaleSummary: (o) => finance.getSaleSummary(o, ID),
  },
  'lib/import/actions.ts': {
    reviewImport: (o) => importing.reviewImport(o, form()),
    runImport: (o) => importing.runImport(o, form()),
  },
  'lib/notifications/actions.ts': {
    saveNoticeSettings: (o) => notifications.saveNoticeSettings(o, 'name', false),
  },
  'lib/patients/actions.ts': {
    createPatient: (o) => patients.createPatient(o, ANY, form()),
    createResponsible: (o) =>
      patients.createResponsible(o, { full_name: 'Sandra Lima', phone: '912345678' }),
    getResponsibleBilling: (o) => patients.getResponsibleBilling(o, ID),
    revealPatientTaxId: (o) => patients.revealPatientTaxId(o, ID),
    searchPatients: (o) => patients.searchPatients(o, 'ana'),
    updatePatient: (o) => patients.updatePatient(o, ID, ANY, form()),
    setPatientStatus: (o) => patients.setPatientStatus(o, ID, 'inactive'),
    archivePatient: (o) => patients.archivePatient(o, ID),
    archivePatientCancelling: (o) => patients.archivePatientCancelling(o, ID, ANY, 1, ANY),
    addLeadChannel: (o) => patients.addLeadChannel(o, ANY, form({ name: 'Panfleto' })),
    setLeadChannelArchived: (o) => patients.setLeadChannelArchived(o, ID, true),
    addInsurance: (o) => patients.addInsurance(o, ANY, form({ name: 'Plano X' })),
    renameInsurance: (o) => patients.renameInsurance(o, ID, ANY, form({ name: 'Plano Y' })),
    setInsuranceActive: (o) => patients.setInsuranceActive(o, ID, false),
  },
  'lib/patients/intake-actions.ts': {
    getIntakePanelData: (o) => intake.getIntakePanelData(o, ID),
    createIntakeLink: (o) => intake.createIntakeLink(o, ID, 'copy'),
    listIntakeHistory: (o) => intake.listIntakeHistory(o, ID),
    emailIntakeLink: (o) => intake.emailIntakeLink(o, ID, 'Olá {link}'),
    listReferrals: (o) => intake.listReferrals(o, ID),
    revokeConsent: (o) => intake.revokeConsent(o, ID, 'Pediu para retirar'),
    getConsentDetail: (o) => intake.getConsentDetail(o, ID),
  },
  'lib/patients/return-actions.ts': {
    logContact: (o) => returns.logContact(o, ANY, form({ patient_id: ID, channel: 'whatsapp' })),
    setNextContact: (o) => returns.setNextContact(o, ANY, form({ patient_id: ID, day: '' })),
  },
  'lib/roles/actions.ts': {
    saveRole: (o) => roles.saveRole(o, ID, ANY, form({ name: 'Recepção', grants: '[]' })),
    deleteRole: (o) => roles.deleteRole(o, ID),
  },
  'lib/rooms-actions.ts': {
    createRoom: (o) => rooms.createRoom(o, ANY, roomForm()),
    updateRoom: (o) => rooms.updateRoom(o, ID, ANY, roomForm()),
    archiveRoom: (o) => rooms.archiveRoom(o, ID),
  },
  'lib/sales/actions.ts': {
    registerSale: (o) => sales.registerSale(o, ANY),
    cancelSale: (o) => sales.cancelSale(o, ID, 'Desistiu'),
    getSaleFutureAppointmentsCount: (o) => sales.getSaleFutureAppointmentsCount(o, ID),
    checkSaleSlots: (o) => sales.checkSaleSlots(o, ANY),
    getSaleOptionsForAppointment: (o) => sales.getSaleOptionsForAppointment(o),
    getPlanRenewal: (o) => sales.getPlanRenewal(o, ID),
  },
  'lib/sales/list-actions.ts': {
    updateSaleDetails: (o) =>
      salesList.updateSaleDetails(o, ID, { ownerId: null, validUntil: null }),
    getSalePanelData: (o) => salesList.getSalePanelData(o, ID),
    adjustSale: (o) =>
      salesList.adjustSale(o, ID, {
        totalCents: 12000,
        quantity: null,
        reason: 'Sessão extra combinada',
        expectedUpdatedAt: '2027-01-01T00:00:00Z',
      }),
  },
  'lib/services/actions.ts': {
    saveService: (o) => services.saveService(o, ANY),
    setServiceStatus: (o) => services.setServiceStatus(o, ID, 'inactive'),
    deleteService: (o) => services.deleteService(o, ID),
  },
  'lib/team/actions.ts': {
    inviteMember: (o) => team.inviteMember(o, ANY, form()),
    resendInvite: (o) => team.resendInvite(o, ID),
    cancelInvite: (o) => team.cancelInvite(o, ID),
    setMemberStatus: (o) => team.setMemberStatus(o, ID, 'inactive'),
    updateMember: (o) => team.updateMember(o, ID, ANY, form()),
  },
}

/** Arquivos 'use server' que não gravam com base na clínica ativa. */
const EXEMPT_FILES: Record<string, string> = {
  'lib/admin/actions.ts': '/admin: a clínica vem explícita no endereço, só admin da plataforma',
  'lib/admin/mfa-actions.ts':
    '/admin/mfa: segundo fator do administrador da plataforma, sem clínica',
  'lib/email/actions.ts': '/admin/email: configuração da plataforma, sem clínica',
  'lib/admin/ai-actions.ts': '/admin/ia: configuração da plataforma, sem clínica',
  'lib/admin/waha-actions.ts': '/admin/waha: servidores da plataforma, sem clínica',
  'lib/auth/accept.ts': 'aceite do link de e-mail: a clínica vem do link e o banco confere',
  'lib/auth/actions.ts': 'entrar e sair: sem clínica',
  'lib/auth/invite.ts': 'senha do convidado: a clínica vem do link e o banco confere',
  'lib/auth/recover.ts': 'redefinição de senha: sem clínica',
  'lib/tenancy/actions.ts': 'é a própria troca de clínica',
  'lib/patients/intake-public-actions.ts':
    'página pública /c/<token>, sem sessão: a clínica vem da linha do link, no banco',
}
const EXEMPT_ACTIONS: Record<string, string> = {
  setThemePreference: 'só grava o cookie de tema deste navegador',
  saveMyData: 'user_profiles é dado da pessoa, não da clínica; a RLS só deixa gravar o próprio',
  endSession: 'sessão de entrada da própria pessoa (auth.sessions), sem clínica',
  endOtherSessions: 'sessões de entrada da própria pessoa, sem clínica',
  changePassword: 'senha da própria pessoa, sem clínica',
  sendPasswordLink: 'link de definição de senha para o e-mail da própria pessoa',
}
/** Ações protegidas que valem para todo membro ativo: não há permissão a conferir. */
const ANY_MEMBER: Record<string, string> = {
  saveMyMembershipPrefs: 'a pessoa muda o PRÓPRIO vínculo; o banco confere que é membro ativo',
  setDefaultAgendaView: 'a visão inicial da agenda é do PRÓPRIO vínculo; o banco confere',
  skipSetupGuide: 'esconder o guia é do PRÓPRIO vínculo; o banco confere que é membro ativo',
}
/** Ações protegidas só do Administrador(a): quem decide é o banco (is_clinic_admin), pelo cliente. */
const ADMIN_ONLY = new Set([
  'saveRole',
  'testAiReply',
  'deleteRole',
  'inviteMember',
  'resendInvite',
  'cancelInvite',
  'setMemberStatus',
  'updateMember',
  'saveChannelProtection',
  'scheduleChannelPause',
  'cancelChannelPause',
])
const DIRECT_ORG_ALLOWED: Record<string, string> = {}

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const sources = ['app', 'components', 'lib'].flatMap((dir) =>
  readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => join(ROOT, dir, name)),
)
const code = (path: string) =>
  readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '$1')
const serverFiles = sources
  .map((path) => ({ file: relative(ROOT, path).replaceAll('\\', '/'), text: code(path) }))
  .filter(({ text }) => /^\s*['"]use server['"]/m.test(text))

describe("arquivos 'use server' (varredura)", () => {
  it('todo arquivo está na tabela de protegidas ou nas exceções', () => {
    expect(serverFiles.map((f) => f.file).sort()).toEqual(
      [...Object.keys(PROTECTED), ...Object.keys(EXEMPT_FILES)].sort(),
    )
  })

  it('nenhum lê a clínica ativa por conta própria', () => {
    const offenders = serverFiles
      .filter(({ text }) =>
        /\b(getActiveOrg|getUserOrgs|loadActiveOrg|listActiveOrgs)\b/.test(text),
      )
      .map((f) => f.file)
      .filter((file) => !(file in DIRECT_ORG_ALLOWED))
    expect(offenders).toEqual([])
  })

  it.each(Object.keys(PROTECTED))('%s: toda ação exportada está na tabela', (file) => {
    const { text } = serverFiles.find((f) => f.file === file)!
    const exported = [...text.matchAll(/^export\s+(?!type\b)(?:async\s+)?\w+\s+(\w+)/gm)]
      .map((m) => m[1])
      .filter((name) => !(name in EXEMPT_ACTIONS))
    expect(exported.sort()).toEqual(Object.keys(PROTECTED[file]).sort())
    expect(text).not.toMatch(/^export\s*[{*]|^export\s+default/m)
  })
})

describe('cada ação protegida recusa tela de outra clínica', () => {
  const actions = Object.values(PROTECTED).flatMap((group) => Object.entries(group))
  beforeEach(() => vi.clearAllMocks())

  it.each(actions)('%s', async (_, call) => {
    for (const rendered of [A, undefined, '']) {
      expect((await call(rendered as never)).error).toBe('clinicChanged')
    }
    expect(spies.audited).not.toHaveBeenCalled()
    expect(spies.admin).not.toHaveBeenCalled()
    expect(spies.revalidate).not.toHaveBeenCalled()
  })

  // Controle: a tela da própria clínica segue adiante (o de cima não passa por argumento ruim).
  it.each(actions)('%s segue quando a clínica é a mesma', async (name, call) => {
    const result = await call(B as never).catch(() => ({ error: 'seguiu' }))
    expect(result.error).not.toBe('clinicChanged')
    if (name in ANY_MEMBER || ADMIN_ONLY.has(name)) expect(spies.audited).toHaveBeenCalled()
    else expect(spies.permission).toHaveBeenCalled()
  })
})

describe('formas de pagamento: sem a permissão nada é gravado', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(Object.entries(PROTECTED['lib/clinic/payment-actions.ts']))('%s', async (_, call) => {
    spies.permission.mockResolvedValueOnce({ allowed: false, scope: 'team' })
    expect((await call(B as never)).error).toBe('forbidden')
    expect(spies.audited).not.toHaveBeenCalled()
    expect(spies.revalidate).not.toHaveBeenCalled()
  })
})

describe('canais: sem a permissão nada é gravado nem sai para o WAHA', () => {
  beforeEach(() => vi.clearAllMocks())

  // Nomes fixos: conectar aceita DUAS permissões, então todas são negadas.
  it.each([
    'connectWhatsApp',
    'getConnectionState',
    'requestPairingCode',
    'renameChannel',
    'reconnectChannel',
    'disconnectChannel',
    'setChannelPaused',
    'reenableChannel',
  ])('%s', async (name) => {
    spies.permission.mockResolvedValue({ allowed: false, scope: 'team' })
    try {
      const result = await PROTECTED['lib/channels/actions.ts'][name](B as never)
      expect(result.error).toBe('forbidden')
      expect(spies.audited).not.toHaveBeenCalled()
      expect(spies.admin).not.toHaveBeenCalled()
    } finally {
      spies.permission.mockResolvedValue({ allowed: true, scope: 'team' })
    }
  })
})

describe('texto do aviso', () => {
  const NAMESPACES = [
    'agenda',
    'aiSettings',
    'appearance',
    'clinicProfile',
    'contacts',
    'finance',
    'hours',
    'myProfile',
    'noticeSettings',
    'patientImport',
    'patients',
    'paymentSettings',
    'roles',
    'rooms',
    'sales',
    'services',
    'team',
    'whatsappChannels',
  ] as const

  it.each([
    ['pt-BR', ptBR],
    ['pt-PT', ptPT],
  ])('%s: existe em todas as telas que gravam', (_, messages) => {
    const all = messages as unknown as Record<string, { errors?: Record<string, string> }>
    const expected = 'A clínica ativa mudou. Recarregue a página.'
    for (const namespace of NAMESPACES) {
      expect(all[namespace].errors?.clinicChanged, namespace).toBe(expected)
    }
    expect((messages as unknown as { shell: Record<string, string> }).shell.clinicChanged).toBe(
      expected,
    )
  })
})
