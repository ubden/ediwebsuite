/** Shapes of the server answers. Only types cross the border. */
import type { User } from '../../server/src/auth.ts';

export type { User } from '../../server/src/auth.ts';
export type { LiveEvent } from '../../server/src/context.ts';
export type { CallOffDetail, LedgerRow, OpenPosition } from '../../server/src/callOffs.ts';
export type { CertificateInfo } from '../../server/src/certificates.ts';
export type { InvoicePayments, OrderHistory, ReportedStock, ReportLink, ShipmentEvent } from '../../server/src/reports.ts';
export type { ShipmentLabel } from '../../server/src/labels.ts';
export type { Connection, Packaging, Part, Partner, Plant, Stored } from '../../server/src/master.ts';
export type { Company } from '../../server/src/context.ts';
export type { MessageReceipt, MessageStatus } from '../../server/src/messages.ts';
export type { ConnectionState, Failure, JobItem, LogLine } from '../../server/src/routes/connections.ts';
export type { MessageDetail, MessageListItem } from '../../server/src/routes/messages.ts';
export type { InvoiceDetail, InvoiceListItem, ShipmentDetail, ShipmentListItem, Today } from '../../server/src/routes/work.ts';
export type { ImportResult, ImportTable } from '../../server/src/importRows.ts';
export type { PartnerDraft, ProgressStep } from '../../server/src/onboarding.ts';
export type { Preset } from '../../server/src/presets.ts';
export type { ListenerState } from '../../server/src/transport/listeners.ts';
export type { Sheet } from '../../server/src/sheet.ts';
export type { TestStep } from '../../server/src/transport/driver.ts';
export interface AppState { setUp: boolean; version: string; user: User | null; lang: User['lang']; company: string | null; demoFailed?: boolean; /** A newer version, only told to administrators. */ update?: string; /** On a server, such as a container. Whoever runs it decides about ports and addresses. */ hosted?: boolean }
export type { UpdateState } from '../../server/src/updates.ts';
