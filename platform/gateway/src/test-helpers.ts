import { jest } from "@jest/globals";
import { common, transaction } from "@brokerflow/contracts";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import type { ServiceClients } from "./clients.js";

export const PASSWORD = "test-password-123";

export const config = loadConfig({
  JWT_SECRET: "x".repeat(40),
  DEMO_USER_PASSWORD: PASSWORD,
  EXPERIMENTS_JSON: JSON.stringify([{ name: "timeline-layout", variants: ["control", "compact"] }]),
});

export function sampleTransaction(): InstanceType<typeof transaction.Transaction> {
  return new transaction.Transaction({
    id: "d-1",
    propertyAddress: "12 Harbour St",
    office: "Downtown",
    coordinatorId: "u-coordinator",
    acceptedDate: "2027-01-04",
    closingDate: "2027-02-15",
    status: transaction.TransactionStatus.ACTIVE,
    parties: [new transaction.Party({ role: transaction.PartyRole.BUYER, name: "Alex", email: "alex@example.com" })],
    milestones: [
      new transaction.Milestone({
        id: "m-1",
        type: transaction.MilestoneType.FINANCING,
        title: "Financing approval",
        dueDate: "2027-02-05",
        ownerRole: "coordinator",
        status: transaction.MilestoneStatus.PENDING,
        health: transaction.MilestoneHealth.AT_RISK,
        dependsOn: [transaction.MilestoneType.APPRAISAL],
      }),
    ],
    summary: new transaction.TransactionSummary({ total: 1, done: 0, atRisk: 1, overdue: 0 }),
    createdAt: "2027-01-04T10:00:00Z",
  });
}

export function fakeClients(): { transaction: jest.Mocked<ServiceClients["transaction"]>; health: jest.MockedFunction<ServiceClients["health"]> } {
  return {
    transaction: {
      createTransaction: jest.fn(async () => sampleTransaction()),
      getTransaction: jest.fn(async () => sampleTransaction()),
      listTransactions: jest.fn(
        async () => new transaction.TransactionPage({ items: [sampleTransaction()], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
      ),
      completeMilestone: jest.fn(async () => sampleTransaction()),
    },
    health: jest.fn(
      async (name: string) =>
        new common.HealthStatus({ service: name, version: "1.0", state: common.HealthState.OK, checks: {} }),
    ),
  } as never;
}

export function makeApp(clients = fakeClients()) {
  return { app: createApp({ config, clients }).callback(), clients };
}
