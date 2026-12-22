import { request } from "../api";

export type PartyKind = "person" | "unit";
export type Party = {
  id: number;
  name: string;
  kind: PartyKind;
  contact: string;
  active: boolean;
  deleted?: boolean;
  revision: number;
};
export type PartyGroup = {
  id: number;
  name: string;
  memberIds: number[];
  active: boolean;
  deleted?: boolean;
  revision: number;
};
export type DeliveryStatus = "draft" | "waiting" | "review" | "returned" | "accepted" | "cancelled";
export type DeliveryAction =
  | "dispatch" | "receive" | "receiveAndAccept" | "accept" | "return" | "reschedule" | "changeParty"
  | "cancel" | "reopen" | "undo" | "linkTask" | "createTask" | "setFollowUp";
export type DeliveryGroup = {
  id: number;
  title: string;
  description: string;
  projectId: number | null;
  matterId: number | null;
  milestoneId: number | null;
  revision: number;
};
export type Delivery = {
  id: number;
  groupId: number;
  projectId: number | null;
  matterId: number | null;
  milestoneId: number | null;
  partyId: number;
  partyName: string;
  partyKind: PartyKind;
  groupTitle: string;
  projectTitle: string | null;
  title: string;
  status: DeliveryStatus;
  dueDate: string | null;
  dueTime: string | null;
  dueTentative: boolean;
  firstDueDate: string | null;
  firstDueTime: string | null;
  followUpDate: string | null;
  isOverdue: boolean;
  isDueToday: boolean;
  isFollowUpDue: boolean;
  isTentativeDue?: boolean;
  isScheduledFollowUpDue?: boolean;
  dispatchedAt: string | null;
  receivedAt: string | null;
  acceptedAt: string | null;
  taskId: number | null;
  revision: number;
};
export type DeliveryEvent = {
  id: number;
  action: DeliveryAction | "create";
  reason: string;
  evidence: string;
  at: string;
  before?: Partial<Delivery>;
  after?: Partial<Delivery>;
};
export type DeliveryDetail = Delivery & { history: DeliveryEvent[] };
export type Collaboration = {
  groups: DeliveryGroup[];
  deliveries: Delivery[];
  parties: Party[];
  partyGroups?: PartyGroup[];
  today: string;
  total?: number;
};
export type NewDelivery = {
  partyId: number;
  title?: string;
  dueDate?: string | null;
  dueTime?: string | null;
  dueTentative?: boolean;
  followUpDate?: string | null;
  dispatched?: boolean;
};
export type GroupChanges = {
  title: string;
  description?: string;
  projectId?: number | null;
  matterId?: number | null;
  milestoneId?: number | null;
  goalId?: number;
  deliveries: NewDelivery[];
};
export type ActionFields = {
  reason?: string;
  evidence?: string;
  receivedDate?: string | null;
  receivedTime?: string | null;
  dueDate?: string | null;
  dueTime?: string | null;
  dueTentative?: boolean;
  followUpDate?: string | null;
  partyId?: number;
  taskId?: number | null;
  taskTitle?: string;
  taskDueDate?: string | null;
};
const root = "/collaboration/";
const rowPath = (id: number) => root + "deliveries/" + id + "/";
const json = (body: object, method = "POST") => ({ method, body: JSON.stringify(body) });

export function getCollaboration(params: {
  projectId?: number | "unassigned";
  matterId?: number;
  groupId?: number;
  attention?: 1;
  directory?: 1;
} = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value != null) query.set(key, String(value));
  }
  return request<Collaboration>(root + (query.size ? "?" + query : ""));
}
export const getDelivery = (id: number) => request<DeliveryDetail>(rowPath(id));
export const createParty = (fields: Pick<Party, "name" | "kind"> & { contact?: string }) =>
  request<Party>(root + "parties/", json(fields));
export const updateParty = (party: Party, fields: Partial<Pick<Party, "name" | "contact" | "active">>) =>
  request<Party>(root + "parties/" + party.id + "/", json({ revision: party.revision, ...fields }, "PATCH"));
export const createPartyGroup = (fields: Pick<PartyGroup, "name" | "memberIds">) =>
  request<PartyGroup>(root + "party-groups/", json(fields));
export const updatePartyGroup = (group: PartyGroup, fields: Partial<Pick<PartyGroup, "name" | "memberIds" | "active">>) =>
  request<PartyGroup>(root + "party-groups/" + group.id + "/", json({ revision: group.revision, ...fields }, "PATCH"));
export function changeDirectoryDeletion(entry: Party | PartyGroup, deleted: boolean) {
  const path = "memberIds" in entry ? "party-groups/" : "parties/";
  const { id, revision } = entry;
  return request<Party | PartyGroup>(root + path + id + "/",
    deleted ? json({ revision }, "DELETE") : json({ revision, deleted: false }, "PATCH"));
}
export const createDeliveryGroup = (fields: GroupChanges) =>
  request<{ group: DeliveryGroup; deliveries: Delivery[] }>(root + "groups/", json(fields));
export const updateDeliveryGroup = (group: DeliveryGroup, fields: Partial<GroupChanges>) =>
  request<{ group: DeliveryGroup; deliveries: Delivery[] }>(
    root + "groups/" + group.id + "/", json({ revision: group.revision, ...fields }, "PATCH"),
  );
export const updateDelivery = (delivery: Delivery, action: DeliveryAction, fields: ActionFields = {}) =>
  request<DeliveryDetail>(rowPath(delivery.id), json({ revision: delivery.revision, action, ...fields }));
export const dispatchDeliveries = (deliveries: Delivery[]) =>
  request<{ deliveries: Delivery[] }>(
    root + "dispatch/", json({ deliveries: deliveries.map(({ id, revision }) => ({ id, revision })) }),
  );

export const deliveryHref = (id: number) => "#/projects?delivery=" + id;
export const deliveryGroupHref = (id: number) => "#/projects?group=" + id;
export function createDeliveryHref(params: {
  goalId?: number;
  matterId?: number;
  projectId?: number;
  milestoneId?: number;
} = {}) {
  const query = new URLSearchParams({ create: "delivery" });
  const { goalId, matterId, projectId, milestoneId } = params;
  for (const [key, value] of Object.entries({ goal: goalId, matter: matterId, focus: projectId, milestone: milestoneId })) {
    if (value != null) query.set(key, String(value));
  }
  return "#/projects?" + query;
}
