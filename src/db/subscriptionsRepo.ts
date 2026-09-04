import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from './client.js';

type Client = PrismaClient | Prisma.TransactionClient;

export async function addSubscription(
  chatId: bigint,
  chainId: bigint,
  contractAddress: string,
  client: Client = prisma,
): Promise<void> {
  await client.telegramSubscription.upsert({
    where: { chatId_chainId_contractAddress: { chatId, chainId, contractAddress } },
    create: { chatId, chainId, contractAddress },
    update: {},
  });
}

export async function removeSubscription(
  chatId: bigint,
  chainId: bigint,
  contractAddress: string,
  client: Client = prisma,
): Promise<number> {
  const { count } = await client.telegramSubscription.deleteMany({
    where: { chatId, chainId, contractAddress },
  });
  return count;
}

export function listSubscriptions(chatId: bigint, client: Client = prisma) {
  return client.telegramSubscription.findMany({ where: { chatId } });
}

export async function addAdminAlert(
  chatId: bigint,
  chainId: bigint,
  contractAddress: string,
  client: Client = prisma,
): Promise<void> {
  await client.telegramAdminAlert.upsert({
    where: { chatId_chainId_contractAddress: { chatId, chainId, contractAddress } },
    create: { chatId, chainId, contractAddress },
    update: {},
  });
}

export async function removeAdminAlert(
  chatId: bigint,
  chainId: bigint,
  contractAddress: string,
  client: Client = prisma,
): Promise<number> {
  const { count } = await client.telegramAdminAlert.deleteMany({
    where: { chatId, chainId, contractAddress },
  });
  return count;
}

export function listAdminAlerts(chatId: bigint, client: Client = prisma) {
  return client.telegramAdminAlert.findMany({ where: { chatId } });
}
