import { z } from "zod";

const maxBigIntId = 9_223_372_036_854_775_807n;
const positiveIntegerPattern = /^[1-9]\d*$/;

export const databaseIdSchema = z
  .string()
  .regex(positiveIntegerPattern, "Must be a positive integer")
  .refine(
    (value) =>
      !positiveIntegerPattern.test(value) || BigInt(value) <= maxBigIntId,
    "Value is too large",
  );
