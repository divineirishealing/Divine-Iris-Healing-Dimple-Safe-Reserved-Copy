"""MongoDB payload for Diabetes & Blood Pressure Wellness Program (admin seed / reference)."""

DIABETES_BP_WELLNESS_PROGRAM_ID = "8f2c6e41-9d3a-4b1e-b5c8-a1d4e7f92b30"

CAUSES_SECTION_BODY = """**Biological & genetic factors** — Family history, inherited tendency, hormonal influences.

**Metabolic imbalance** — Insulin resistance, excess sugar in the blood, weight gain.

**Lifestyle patterns** — Sedentary routine, poor food choices, irregular sleep, low physical activity.

**Chronic stress** — Continuous mental pressure, overthinking, prolonged anxiety.

**Emotional & mental factors** — Suppressed anger, fear, resentment, grief, feeling overwhelmed.

**Subconscious beliefs & patterns** — “I'm not safe”, “I have to always be in control”, self-neglect, emotional eating.

**Energetic & metaphysical factors** — Long-term stress in the nervous system; energy blocks in key chakras (solar plexus, heart, root).

**Ageing & cellular changes** — Natural changes in metabolism, hormonal shifts, and reduced cellular efficiency.

**These factors together can lead to:** higher blood sugar levels; increased blood pressure; metabolic imbalance; stress on heart and blood vessels; impact on kidneys and overall well-being.

A holistic approach recognises that diabetes and high blood pressure are influenced by a combination of physical, emotional, mental, energetic and lifestyle factors — and works on restoring balance at all these levels."""

JOURNEY_BODY = """A gentle, non-invasive complementary wellness journey designed for individuals living with diabetes and high blood pressure.

The program explores the emotional, mental, subconscious and energetic dimensions of well-being through channelized healings, emotional release and subconscious reprogramming.

It focuses on exploring emotional burdens, limiting beliefs, unresolved experiences and recurring stress patterns while encouraging relaxation, self-awareness, emotional resilience and healthier behavioural patterns.

Our intention is to nurture the whole person — mind, body and emotions — and support a healthier relationship with oneself.

**Healing Beyond the Numbers. Nurturing Balance Within.**

*This program is complementary wellness support, not a medical treatment or cure. It does not replace prescribed medication, medical supervision or regular health monitoring.*"""

WHO_FOR_BODY = """- People living with Diabetes seeking complementary emotional and holistic wellness support.
- People experiencing High Blood Pressure (Hypertension).
- Individuals diagnosed with Prediabetes who wish to adopt proactive wellness practices.
- People carrying bitterness, resentment, anger, hatred or suppressed emotions.
- Individuals experiencing chronic stress, anxiety, worry and emotional heaviness.
- People carrying childhood trauma, emotional neglect or unresolved childhood wounds.
- Individuals struggling with unresolved grief, heartbreak, betrayal or painful past experiences.
- People experiencing fear, insecurity, lack of emotional safety and trust issues.
- Individuals with low self-worth, guilt, shame and self-neglect patterns.
- People struggling with emotional eating, unhealthy coping mechanisms and repetitive behavioural patterns.
- Individuals carrying family conditioning, inherited beliefs and generational emotional patterns.
- People experiencing mental overload, excessive responsibilities, work-life imbalance and difficulty finding inner peace."""

DIABETES_BP_WELLNESS_PROGRAM = {
    "id": DIABETES_BP_WELLNESS_PROGRAM_ID,
    "title": "Diabetes & Blood Pressure Wellness Program",
    "category": "Wellness",
    "description": (
        "A holistic journey towards inner balance and well-being — "
        "complementary emotional and energetic support for diabetes and high blood pressure."
    ),
    "image": "/programs/diabetes-bp-interconnected-causes.jpg",
    "link": "/program",
    "visible": True,
    "enrollment_open": True,
    "enrollment_status": "open",
    "program_type": "online",
    "session_mode": "online",
    "enable_online": True,
    "enable_offline": True,
    "enable_in_person": False,
    "show_pricing_on_card": True,
    "content_sections": [
        {
            "id": "journey",
            "section_type": "journey",
            "title": "The Journey",
            "subtitle": "A holistic journey towards inner balance and well-being.",
            "body": JOURNEY_BODY,
            "is_enabled": True,
            "order": 0,
        },
        {
            "id": "holistic_causes",
            "section_type": "custom",
            "title": "What Can Contribute to Diabetes & High Blood Pressure (BP)?",
            "subtitle": "A Holistic View of Interconnected Causes",
            "body": CAUSES_SECTION_BODY,
            "image_url": "/programs/diabetes-bp-interconnected-causes.jpg",
            "image_fit": "contain",
            "image_position": "center top",
            "is_enabled": True,
            "order": 0.5,
        },
        {
            "id": "who_for",
            "section_type": "who_for",
            "title": "Who It Is For?",
            "subtitle": "A gentle invitation for those who resonate",
            "body": WHO_FOR_BODY,
            "is_enabled": True,
            "order": 1,
        },
        {
            "id": "experience",
            "section_type": "experience",
            "title": "Your Experience",
            "body": "",
            "is_enabled": False,
            "order": 2,
        },
        {
            "id": "why_now",
            "section_type": "why_now",
            "title": "Why Explore This Now?",
            "subtitle": "Balance beyond the numbers",
            "body": (
                "When blood sugar and blood pressure readings feel like the whole story, "
                "the deeper emotional, mental and energetic roots can remain unaddressed. "
                "This journey offers a calm space to release what weighs on the heart and nervous system, "
                "so you can support whole-person well-being alongside your medical care."
            ),
            "is_enabled": True,
            "order": 3,
        },
    ],
}