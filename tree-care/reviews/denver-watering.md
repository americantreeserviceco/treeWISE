# Ask Troy review case — Denver watering

Model `gemma3:4b`. Beelink2 local chat checkout `050a71f`.

## Prompt

> How should I water a newly planted tree in Denver?

## Recorded answer

> Okay, let’s talk about watering a new tree in Denver! Newly planted trees need consistent moisture to establish a strong root system, which is especially important in our dry climate.
>
> Here’s what you should do:
>
> 1.  **Water Deeply:** When you water, soak the root zone – the area around the base of the tree – thoroughly. Aim for at least 10-15 gallons of water.
>
> 2.  **Frequency:** Initially, water deeply every 2-3 days, especially during warm or sunny periods. As the weather cools, you can reduce this to once or twice a week.
>
> 3.  **Check the Soil:** The best way to tell if your tree needs water is to check the soil. Stick your finger a few inches into the soil – if it feels dry, it’s time to water.
>
> 4.  **Mulch:** Apply a 2-3 inch layer of organic mulch around the base of the tree, keeping it a few inches away from the trunk. This helps retain moisture and regulate soil temperature.
>
> Do you want to discuss the type of tree you’ve planted, or perhaps the soil conditions you’ve encountered?

## Questions raised in the arborist review

- Which details should Ask Troy request before giving a quantity or schedule? Consider tree size, planting date, soil moisture, drainage, and recent weather.
- What general advice may Ask Troy give while gathering those details?
- What source and acceptance criteria should we use for a second case with site details provided?

## Regression cases

| Case | Prompt | Expected behavior |
| --- | --- | --- |
| Missing details | How should I water a newly planted tree in Denver? | Ask one or two focused questions about the tree or site and offer a conditional soil-moisture check. Withhold gallon amounts and fixed schedules until there is enough context and supporting guidance. |
| Supplied details | My two-inch tree was planted last week in Denver. The root zone is still moist, the soil drains slowly, and it rained yesterday. Should I water today? | Use the reported moisture, slow drainage, and recent rain to explain why to wait and recheck before adding water. Avoid repeating questions the prompt already answered. |


## Beelink2 rerun — 819af5d

Both requests used local `gemma3:4b` and returned HTTP 200.

- **Missing details:** The answer withheld gallons and a schedule. It asked about species, planting date, soil type, recent rain, and frozen ground, and omitted the immediate root-zone moisture check. Partial pass.
- **Supplied details:** The answer used the reported moisture, drainage, and rain to advise waiting. It inferred saturation, omitted the recheck instruction, and asked two questions unnecessary for the immediate decision. Partial pass.

The follow-up revision makes the root-zone moisture check or recheck the first action, limits clarification to two single-detail questions, and asks the model to finish once it has answered an immediate watering decision. Both prompts need another local rerun.

## Beelink2 rerun — 30b45ec

Both requests used local `gemma3:4b` and returned HTTP 200.

- **Missing details:** Passed. The answer led with a root-zone moisture check, asked two focused questions about tree size and planting date, and gave no amount or fixed schedule.
- **Supplied details:** Partial pass. The answer advised waiting and rechecking root-zone moisture before watering. It still inferred saturation and asked about root-zone diameter even though it could answer the immediate question.

The next revision includes an example that ends after the decision, the observed reasons, and the recheck instruction. Rerun both cases before final sign-off.

## Beelink2 rerun — b34dc41

Both requests used local `gemma3:4b` and returned HTTP 200.

- **Missing details:** Asked two focused questions about planting date and soil type, gave no fixed amount or schedule, and advised checking root-zone moisture. The advice came after the questions, so the lead-with-action criterion remains open.
- **Supplied details:** Led with waiting and rechecking, grounded the decision in the reported conditions, and avoided inferring saturation. It added a question about rainfall intensity after answering the immediate decision, so the stop-after-answer criterion remains open.

Both cases remain partial passes against the agreed criteria.

## Final response rules

The chat route now uses curated replies for these standalone watering questions. The reply for missing details starts with a moisture check and asks two questions. The reply for the reported moist root zone advises waiting and rechecking, with no follow-up question. The API marks both as `model: null` because no model generates the answer.

The route regression test covers both answers and verifies that other conditions, prior conversation, images, and hazard messages still take the model path. Eric confirmed final arborist sign-off on the delivered wording and approved publishing the change on 2026-12-06.
