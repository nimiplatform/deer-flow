---
name: podcast-generation
description: Produce a narrated or multi-speaker podcast and its written transcript.
---
# Produce a podcast

Develop the topic into a conversation. Keep each turn's speaker and exact narration together. Match the user's language and use only voices selected by the user or available in Nimi. Use `list_narrators` to discover valid voice IDs for the configured speech model. Use `create_podcast` with the title, ordered lines and language. Present both the resulting audio and the transcript. A failure in one speaker's recording requires reporting the incomplete episode.
