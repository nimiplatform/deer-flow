---
name: ppt-generation
description: Build a PowerPoint deck from a slide plan, images and speaker notes.
---
# Build a presentation

Plan a sequence of slides and collect source material first. Generate missing visual material with `create_media` or use images from the conversation. When every slide has an image, pass their conversation file paths and the original slide plan to `assemble_presentation` in reading order. Specify 16:9 or 4:3 in the plan and place each requested presenter note in the corresponding slide’s `speaker_notes` field. Present the resulting PowerPoint file.
