import { z } from "zod";

const requirement = z.string().min(1);
const tracking = z.object({
  community: z.object({ requirement, hours: z.number().positive().max(1000) }).optional(),
  literacy: z.object({ requirement }).optional(),
  online: z.object({ requirement, credits: z.number().positive().max(30) }).optional(),
});

export const graduationRuleSchema = z.object({
  id: requirement, jurisdiction: requirement, version: requirement, pathway: requirement,
  effectiveFrom: z.iso.date(), effectiveTo: z.iso.date().nullable(),
  requiredCredits: z.number().positive(), electives: z.number().nonnegative(),
  groups: z.array(z.object({ name: requirement, credits: z.number().positive() })),
  other: z.array(requirement), source: z.url({ protocol: /^https$/ }),
  tracking: tracking.optional(),
}).refine(rule => Object.values(rule.tracking ?? {}).every(item => rule.other.includes(item.requirement)),
  "Tracked requirements must be listed in the pathway.");

export type GraduationRule = z.infer<typeof graduationRuleSchema>;

export function trackedGraduationRequirements(rule: GraduationRule): z.infer<typeof tracking> {
  if (rule.tracking) return rule.tracking;
  if (rule.jurisdiction !== "Ontario" || !["on-2020", "on-2024", "on-2025"].includes(rule.id)) return {};
  // Existing Ontario policy rows predate the structured tracking settings.
  const standard = {
    community: { requirement: "40 hours of community involvement", hours: 40 },
    literacy: { requirement: "Literacy requirement" },
    online: { requirement: "2 online learning credits or exemption", credits: 2 },
  };
  return Object.fromEntries(Object.entries(standard).filter(([, item]) => rule.other.includes(item.requirement)));
}

export const literacyMethods = ["OSSLT", "OLC4O", "School-approved alternative"] as const;
