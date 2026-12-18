"use server";

import { KSS } from "@nawadi/core";
import { revalidatePath } from "next/cache";
import { systemAdminActionClient } from "../safe-action";

// Create instructiegroep
export const createInstructiegroep = systemAdminActionClient
  .metadata({ name: "kss.instructiegroep.create" })
  .inputSchema(KSS.createInstructiegroepSchema)
  .action(async ({ parsedInput }) => {
    const result = await KSS.InstructieGroep.create(parsedInput);
    revalidatePath("/secretariaat/kss/instructiegroepen");
    return result;
  });

// Update instructiegroep
export const updateInstructiegroep = systemAdminActionClient
  .metadata({ name: "kss.instructiegroep.update" })
  .inputSchema(KSS.updateInstructiegroepSchema)
  .action(async ({ parsedInput }) => {
    const result = await KSS.InstructieGroep.update(parsedInput);
    revalidatePath("/secretariaat/kss/instructiegroepen");
    return result;
  });

// Delete instructiegroep
export const deleteInstructiegroep = systemAdminActionClient
  .metadata({ name: "kss.instructiegroep.delete" })
  .inputSchema(KSS.deleteInstructiegroepSchema)
  .action(async ({ parsedInput }) => {
    const result = await KSS.InstructieGroep.remove(parsedInput);
    revalidatePath("/secretariaat/kss/instructiegroepen");
    return result;
  });

// Add course to instructiegroep
export const addCourseToInstructiegroep = systemAdminActionClient
  .metadata({ name: "kss.instructiegroep.addCourse" })
  .inputSchema(KSS.addCourseToInstructiegroepSchema)
  .action(async ({ parsedInput }) => {
    const result = await KSS.InstructieGroep.addCourse(parsedInput);
    revalidatePath("/secretariaat/kss/instructiegroepen");
    return result;
  });

// Remove course from instructiegroep
export const removeCourseFromInstructiegroep = systemAdminActionClient
  .metadata({ name: "kss.instructiegroep.removeCourse" })
  .inputSchema(KSS.removeCourseFromInstructiegroepSchema)
  .action(async ({ parsedInput }) => {
    const result = await KSS.InstructieGroep.removeCourse(parsedInput);
    revalidatePath("/secretariaat/kss/instructiegroepen");
    return result;
  });
