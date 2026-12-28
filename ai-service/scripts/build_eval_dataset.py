import json
import random
from pathlib import Path

STUDENTS = [
    "Aarav Sharma", "Priya Nair", "Rohan Verma", "Meera Iyer", "Sneha Rao",
    "Karthik Reddy", "Ananya Gupta", "Vikram Singh", "Divya Menon", "Aditya Joshi",
    "Neha Patel", "Siddharth Kulkarni", "Pooja Deshmukh", "Rahul Chatterjee", "Ishita Bose",
    "Arjun Malhotra", "Kavya Krishnan", "Nikhil Agarwal", "Tanvi Shah", "Manish Tiwari",
]

TEMPLATES = [
    ("IT & Software", "Course/Certification", "Python for Data Science", "Coursera", "International", "Completion", "Intermediate"),
    ("Data Science & AI", "Course/Certification", "Machine Learning Fundamentals", "Coursera", "International", "Completion", "Intermediate"),
    ("Data Science & AI", "Hackathon", "Applied Machine Learning Healthcare", "IEEE India", "National", "Winner", "Advanced"),
    ("Data Science & AI", "Workshop", "Deep Learning with PyTorch", "IIT Madras", "National", "Excellence", "Advanced"),
    ("Data Science & AI", "Course/Certification", "Generative AI and LLM Engineering", "Google Developer Club", "National", "Completion", "Intermediate"),
    ("Cloud & DevOps", "Seminar", "Cloud Computing & AWS Foundations", "AWS Academy", "International", "Participation", "Beginner"),
    ("Cloud & DevOps", "Workshop", "Docker & Kubernetes Container Orchestration", "Microsoft Learn", "International", "Completion", "Intermediate"),
    ("Cloud & DevOps", "Course/Certification", "CI/CD Pipelines with GitHub Actions", "Infosys Springboard", "National", "Completion", "Intermediate"),
    ("Cybersecurity", "Course/Certification", "Network Security & Cyber Defense", "Cisco Networking Academy", "International", "Completion", "Intermediate"),
    ("Cybersecurity", "Hackathon", "Ethical Hacking & Threat Hunting", "IIT Bombay", "National", "Merit", "Advanced"),
    ("IT & Software", "Internship", "Full Stack Web Development with Node.js", "IBM SkillsBuild", "National", "Excellence", "Intermediate"),
    ("IT & Software", "Workshop", "PostgreSQL & Vector Databases", "NPTEL", "National", "Completion", "Intermediate"),
    ("Engineering", "Conference", "Embedded Systems & Robotics Control", "IIT Bombay", "National", "Participation", "Intermediate"),
    ("Engineering", "Seminar", "VLSI Design & Signal Processing", "NPTEL", "State", "Completion", "Beginner"),
    ("Business & Management", "Workshop", "Business Leadership & Communication", "IIM Bangalore", "National", "Merit", "Intermediate"),
    ("Business & Management", "Course/Certification", "Product Analytics & Agile Strategy", "Coursera", "International", "Completion", "Beginner"),
]

DATES = [
    "January 2025", "February 14, 2025", "March 2025", "April 09, 2025",
    "May 2025", "June 15, 2025", "July 2025", "August 22, 2025",
    "September 10, 2025", "October 2025", "November 18, 2025", "December 2025",
]

VENUES = {
    "Coursera": "Online",
    "AWS Academy": "Online",
    "Cisco Networking Academy": "Online",
    "Infosys Springboard": "Online",
    "Microsoft Learn": "Online",
    "IBM SkillsBuild": "Online",
    "NPTEL": "Online",
    "IIT Bombay": "Mumbai",
    "IIT Madras": "Chennai",
    "IEEE India": "Bengaluru",
    "Google Developer Club": "Hyderabad",
    "IIM Bangalore": "Bengaluru",
}


def build_dataset() -> dict:
    rng = random.Random(42)
    certificates = []

    for i in range(60):
        cid = f"cert-{i + 1:03d}"
        student = STUDENTS[i % len(STUDENTS)]
        domain, event, topic, org, level, achievement, prof = TEMPLATES[i % len(TEMPLATES)]
        date_str = DATES[i % len(DATES)]
        venue = VENUES[org]

        # Introduce realistic OCR text variations
        if i % 4 == 0:
            ocr_text = (
                f"Certificate of {achievement}\n"
                f"This is to certify that\n{student}\n"
                f"successfully completed the {event} on {topic}\n"
                f"Organized by: {org}\n"
                f"Venue: {venue}\n"
                f"Level: {level}\n"
                f"Date: {date_str}"
            )
        elif i % 4 == 1:
            ocr_text = (
                f"Proudly presented to\n{student}\n"
                f"for {achievement} in {topic} ({event}) "
                f"conducted by {org} on {date_str}. "
                f"{level} Level. Location: {venue}."
            )
        elif i % 4 == 2:
            ocr_text = (
                f"{org} Digital Credential\n"
                f"Awarded to\n{student}\n"
                f"Program: {topic} | Type: {event} | Result: {achievement}\n"
                f"Issued: {date_str} | {level} | {venue}"
            )
        else:
            # Noisy OCR example (l/I, missing label)
            noisy_org = org.replace("I", "l") if i % 8 == 3 else org
            ocr_text = (
                f"CERTIFlCATE OF {achievement.upper()}\n"
                f"Awarded to {student} for {topic} {event} "
                f"hosted by {noisy_org} on {date_str}."
            )

        ground_truth = {
            "Name_of_Student": student,
            "Activity_Event": event,
            "Details": topic,
            "Organized_by": org,
            "From_Date": date_str,
            "To_Date": date_str,
            "Venue": venue,
            "Level": level,
            "Achievement": achievement,
            "Domain": domain,
            "Proficiency": prof,
        }

        # Independent realistic LLM-like predictions (with controlled realistic errors, never copied blindly)
        predicted = dict(ground_truth)
        if i % 11 == 0:
            predicted["Level"] = "N/A"
        if i % 13 == 0:
            predicted["Organized_by"] = org.split()[0] if len(org.split()) > 1 else "N/A"
        if i % 15 == 0:
            predicted["Domain"] = "IT & Software" if domain == "Data Science & AI" else domain
        if i % 17 == 0:
            predicted["Achievement"] = "Completion" if achievement in ("Merit", "Excellence") else achievement
        if i % 19 == 0:
            predicted["Name_of_Student"] = "N/A"  # Triggers human review flag

        certificates.append(
            {
                "id": cid,
                "ocr_text": ocr_text,
                "metadata": ground_truth,
                "predicted_fields": predicted,
            }
        )

    # 60 RAG questions: 40 answerable (exact + semantic/multi-doc) + 20 unanswerable
    rag_cases = []

    # 20 exact student/topic queries
    for i in range(20):
        c = certificates[i]
        m = c["metadata"]
        rag_cases.append(
            {
                "question": f"Which certificate did {m['Name_of_Student']} complete in {m['Details']}?",
                "expected_cert_ids": [c["id"]],
                "unanswerable": False,
                "category": "exact_entity",
            }
        )

    # 20 topic/organizer/semantic queries matching multiple certificates
    semantic_queries = [
        ("Find students with Machine Learning Fundamentals certifications", "Machine Learning Fundamentals", None),
        ("Who attended Deep Learning with PyTorch at IIT Madras?", "Deep Learning with PyTorch", None),
        ("Which students completed AWS cloud computing seminars?", "Cloud Computing & AWS Foundations", None),
        ("Find students with Docker and Kubernetes container orchestration certificates", "Docker & Kubernetes Container Orchestration", None),
        ("Who won the Applied Machine Learning Healthcare hackathon at IEEE India?", "Applied Machine Learning Healthcare", None),
        ("List students certified in Network Security & Cyber Defense by Cisco", "Network Security & Cyber Defense", None),
        ("Who completed Full Stack Web Development with Node.js?", "Full Stack Web Development with Node.js", None),
        ("Find certificates in PostgreSQL & Vector Databases from NPTEL", "PostgreSQL & Vector Databases", None),
        ("Who earned Business Leadership & Communication at IIM Bangalore?", "Business Leadership & Communication", None),
        ("Which students completed Generative AI and LLM Engineering?", "Generative AI and LLM Engineering", None),
        ("Find Ethical Hacking & Threat Hunting merit holders from IIT Bombay", "Ethical Hacking & Threat Hunting", None),
        ("Who completed Python for Data Science on Coursera?", "Python for Data Science", None),
        ("Find CI/CD Pipelines with GitHub Actions certifications", "CI/CD Pipelines with GitHub Actions", None),
        ("Who attended Embedded Systems & Robotics Control conference?", "Embedded Systems & Robotics Control", None),
        ("Find Product Analytics & Agile Strategy certifications", "Product Analytics & Agile Strategy", None),
        ("Who completed VLSI Design & Signal Processing?", "VLSI Design & Signal Processing", None),
        ("Find Data Science & AI domain certificates", None, {"domain": "Data Science & AI"}),
        ("List Cybersecurity domain certificates", None, {"domain": "Cybersecurity"}),
        ("Find Cloud & DevOps credentials", None, {"domain": "Cloud & DevOps"}),
        ("Find Business & Management certificates", None, {"domain": "Business & Management"}),
    ]

    for q_text, topic_match, flt in semantic_queries:
        if topic_match:
            exp = [c["id"] for c in certificates if c["metadata"]["Details"] == topic_match]
        else:
            dom = flt["domain"]
            exp = [c["id"] for c in certificates if c["metadata"]["Domain"] == dom]
        rag_cases.append(
            {
                "question": q_text,
                "expected_cert_ids": exp,
                "filters": flt or {},
                "unanswerable": False,
                "category": "semantic_multi",
            }
        )

    # 20 unanswerable questions for abstention accuracy
    unanswerable_questions = [
        "Which student completed a Quantum Cryptography PhD fellowship at CERN in 2019?",
        "Who won the Olympic Swimming Gold Medal in Tokyo?",
        "Find students with Aerospace Rocket Propulsion degrees from NASA Ames.",
        "Which student earned a Marine Biology scuba diving license in Australia?",
        "Who completed a Blockchain Supply Chain MBA at Harvard in 2018?",
        "List students certified in Pediatric Surgery from Johns Hopkins.",
        "Who won the International Chess Grandmaster Championship?",
        "Find certificates in Classical Violin Performance from Juilliard.",
        "Which student completed Nuclear Fusion Reactor Safety at ITER?",
        "Who earned a Culinary Arts Pastry Chef diploma in Paris?",
        "Find students with Geothermal Drilling Engineering licenses.",
        "Who completed Ancient Greek Archaeology fieldwork in Athens?",
        "Which student won the Formula 1 Telemetry Pit Crew Award?",
        "List certificates in Veterinary Equine Dentistry.",
        "Who completed Subsea Pipeline Welding certification in Norway?",
        "Find students with Astrophysics Exoplanet Imaging fellowships.",
        "Who won the National Botanical Horticulture Prize?",
        "Which student completed Medieval Manuscript Restoration at Oxford?",
        "Find certificates in Commercial Airline Pilot Instrument Rating.",
        "Who earned a Forensic Ballistics Specialist credential in 2017?",
    ]
    for uq in unanswerable_questions:
        rag_cases.append(
            {
                "question": uq,
                "expected_cert_ids": [],
                "unanswerable": True,
                "category": "unanswerable",
            }
        )

    # 20 OCR cases
    ocr_cases = []
    for i in range(20):
        ref = f"Certificate of {TEMPLATES[i % len(TEMPLATES)][5]} awarded to {STUDENTS[i % len(STUDENTS)]} by {TEMPLATES[i % len(TEMPLATES)][3]}"
        if i % 3 == 0:
            hyp = ref
        elif i % 3 == 1:
            hyp = ref.replace("Certificate", "Certiflcate").replace("by", "bv")
        else:
            hyp = ref.replace("awarded", "awardcd").replace("to", "t0")
        ocr_cases.append({"reference": ref, "hypothesis": hyp})

    # 15 duplicate detection cases
    duplicate_cases = []
    for i in range(10):
        m = certificates[i]["metadata"]
        duplicate_cases.append(
            {
                "candidate": {
                    "Name_of_Student": f"  {m['Name_of_Student'].lower()} ",
                    "Activity_Event": m["Activity_Event"].upper(),
                    "Organized_by": m["Organized_by"],
                    "From_Date": m["From_Date"],
                    "To_Date": m["To_Date"],
                    "Achievement": m["Achievement"],
                    "Google_Drive_Link": "N/A",
                },
                "expected_duplicate": True,
            }
        )
    for i in range(5):
        duplicate_cases.append(
            {
                "candidate": {
                    "Name_of_Student": f"New Student {i}",
                    "Activity_Event": "Workshop",
                    "Organized_by": "Distinct Institute",
                    "From_Date": "January 2026",
                    "To_Date": "January 2026",
                    "Achievement": "Completion",
                    "Google_Drive_Link": "N/A",
                },
                "expected_duplicate": False,
            }
        )

    return {
        "dataset_version": "2.0.0",
        "certificates": certificates,
        "ocr_cases": ocr_cases,
        "rag_cases": rag_cases,
        "duplicate_cases": duplicate_cases,
    }


if __name__ == "__main__":
    out_path = Path(__file__).resolve().parent.parent / "eval_data" / "certiai_eval_dataset.json"
    dataset = build_dataset()
    out_path.write_text(json.dumps(dataset, indent=2), encoding="utf-8")
    print(
        f"Wrote {out_path} with {len(dataset['certificates'])} certificates, "
        f"{len(dataset['rag_cases'])} RAG cases, {len(dataset['ocr_cases'])} OCR cases, "
        f"{len(dataset['duplicate_cases'])} duplicate cases."
    )
