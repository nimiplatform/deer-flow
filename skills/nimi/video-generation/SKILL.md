---
name: video-generation
description: Create a video from a scene description or reference images and return it to the conversation.
---
# Generate a video

Describe the action, framing, camera movement and continuity in the prompt. Call `create_media` with `kind="video"`. Use the user's requested duration, aspect ratio and resolution when supplied. Pass the conversation paths of any reference images. Present the returned video. If the selected model declines the inputs, show the reason and leave the source files intact.
