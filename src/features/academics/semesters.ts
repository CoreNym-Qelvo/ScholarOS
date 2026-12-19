import type { Course, Profile } from "@/lib/model";

export function semesterSummaries(plan: Profile["semesterPlan"], courses: Course[]) {
  const available = new Map(courses.map(course => [course.id,course]));
  return (plan ?? []).map(({targetCredits,courseIds}, index) => {
    const assigned: Course[] = [];
    let selected = 0;
    let completed = 0;
    for (const id of courseIds) {
      const course = available.get(id);
      if (!course) continue;
      available.delete(id);
      assigned.push(course);
      if (course.status !== "Dropped") selected += course.credits;
      if (course.status === "Completed") completed += course.credits;
    }
    return {
      semester:index + 1, targetCredits, courses:assigned,
      selected:+selected.toFixed(4), completed:+completed.toFixed(4),
    };
  });
}
