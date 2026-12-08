---
title: 'Pricing AI images by GPU seconds: how credits work in MintUI Cloud'
slug: pricing-ai-images-by-gpu-seconds
status: published
visibility: public
excerpt: >-
  Why MintUI Cloud charges by the GPU time an image takes instead of tiers or a subscription, and
  how 1K, 2K and 4K end up at 2, 6 and 15 credits.
categories:
  - ai
  - image-generation
layout: journal
coverImage: ./images/download-4-.png
coverAlt: MintUI Cloud logo and a sample image, with credit prices for 1K, 2K and 4K images
featured: false
updatedAt: '2026-12-08T14:41:43.593Z'
publishedAt: '2026-12-08T14:41:43.593Z'
type: post
author: krasenslavov
---

Running an image model well takes a fast GPU, and not everyone has one. [MintUI Cloud](https://cloud.havemint.com/?utm_source=gbti&utm_medium=listing) runs three open models on cloud GPUs, so you describe an image in a browser and get it back, on any device. This post explains the one design decision that shaped the whole service: how we charge.

## What it does

- **Three models:** Z-Image Turbo for fast photoreal images, FLUX.2 klein 4B for new images that follow instructions, and Qwen Image for text inside images and fine detail.
- **Styles:** more than 30 looks, such as watercolour, claymation or pixel art, applied to a prompt you leave as it is. You can save your own.
- **Edit:** upload a photo, brush over the part to change and describe the change. The rest of the image stays as it was.
- **Voice:** press the mic and speak your prompt in English, Bulgarian, French, German, Italian or Spanish. It is turned into text, and the recording is deleted as soon as the text exists.
- **Animated GIFs:** make each frame as an edit of the one before, then join them with your own speed and loop.
- **Sizes up to 4K, history and share links:** every image keeps its prompt, model and seed, so you can make it again or change it.

## The cost is seconds of GPU, not images

Every image rents a GPU for some number of seconds. A small model at 1024 px takes a few seconds. The same prompt at 4K takes many times longer. A flat "per image" price either overcharges small images or loses money on big ones, so credits are proportional to billed GPU time:

- 1 credit is about 10 seconds of billed GPU time, including start-up (our own measurement, not a promise for each image).
- With Z-Image Turbo, a 1K image is 2 credits, 2K is 6 and 4K is 15. With FLUX.2 klein 4B they are 2, 4 and 13.
- A 4K image is made at 2K and then upscaled, because that gives sharper detail than asking the model for 4K directly. "4K fast" upscales a 1K image instead: it costs less and is ready sooner.
- Edits are 3 credits with FLUX.2 klein 4B. Voice prompts are free, and joining GIF frames costs nothing, because each frame is already an ordinary image.

## Start-up time is a real cost

A serverless GPU worker that has been idle has to start, load the model and then draw. We count that time in the credits, so the first image after a quiet period costs the same as the next. We did not want a cold-start surcharge users could not predict or avoid.

## No tiers, no subscription

Credits are bought once and stay valid for 12 months.   
  
  
**There are three packs: **  
  
  
- €5 for 500 credits,   
- €10 for 1,200 and   
-  20 for 3,000, so a Z-Image image works out at between €0.0133 and €0.0200 depending on the pack.   
  
  
** Prices are in euros for the EU, including VAT. New accounts get 20 free credits, enough to try every model.*

## What we would tell anyone pricing a GPU product

1. Measure billed seconds, including start-up, before you set any price.
2. Make the unit of price the same as the unit of cost, so a bigger job simply costs more.
3. Show the price before the user presses the button. The Generate and Edit buttons show what the image will cost.
4. Say plainly what is not covered. We keep images for 30 days, and credits expire after 12 months. A failed or blocked image costs nothing: its credits go straight back.

## Try it

New accounts get 20 free credits at: <a href="https://cloud.havemint.com/?utm_source=gbti&amp;utm_medium=listing and the full price table is at https://havemint.com/mintui/cloud/?utm_source=gbti&amp;utm_medium=listing" rel="noopener" target="_blank">https://cloud.havemint.com/?utm_source=gbti&amp;utm_medium=listing and the full price table is at https://havemint.com/mintui/cloud/?utm_source=gbti&amp;utm_medium=listing</a>

The same models also run on your own machine with the free, MIT-licensed MintUI: <a href="https://github.com/havemint/MintUI" rel="noopener" target="_blank">https://github.com/havemint/MintUI</a>
