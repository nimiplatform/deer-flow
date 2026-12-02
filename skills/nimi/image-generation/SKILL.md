---
name: image-generation
description: Make new images or use images attached to a DeerFlow conversation as visual references.
---
# Generate an image

Translate the brief into a concrete prompt with its subject, composition, intended use, style and requested text. Use `create_media` with `kind="image"`, the prompt and any requested size or aspect ratio. Pass reference images as paths to the user's files in this conversation. Present the returned output files with `present_file`. Keep an existing reference unchanged.
