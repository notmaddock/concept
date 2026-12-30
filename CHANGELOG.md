# Changelog

## [0.4.1](https://github.com/notmaddock/concept/compare/v0.4.0...v0.4.1) (2026-12-30)


### Bug Fixes

* **documents:** address drive disconnect review findings ([9ef87e7](https://github.com/notmaddock/concept/commit/9ef87e7cf3bda761b66b911a17134c607f27ae1b))
* **documents:** address review findings on the delete dialog ([7923a5f](https://github.com/notmaddock/concept/commit/7923a5f65ef046a0137433885acf99432833b3cd))
* **documents:** address review of Drive metadata preview ([415f25d](https://github.com/notmaddock/concept/commit/415f25d0a30f17ef633a15064ad0a3c552298e57))
* **documents:** coordinate drive copy staging and direct recovery ([fc2e5d3](https://github.com/notmaddock/concept/commit/fc2e5d38ff8d351cf9a624ddbad4991c8f143d7b))
* **documents:** enforce the package size limit before admitting assets ([0d3c9df](https://github.com/notmaddock/concept/commit/0d3c9dfa9c26bd8543eb5506aa0eddf69003a411))
* **documents:** enforce the package size limit before admitting assets ([ebdf4fe](https://github.com/notmaddock/concept/commit/ebdf4feda74f4411ae53e649c4f85466f8b9bbd7))
* **documents:** guard empty batches and merges and avoid duplicate open errors ([7c2d494](https://github.com/notmaddock/concept/commit/7c2d494e61edf98598a2c7af8adeb4c4dbda4c8f))
* **documents:** guard local save retry against stale flush outcomes ([7fbe0c8](https://github.com/notmaddock/concept/commit/7fbe0c848f452e02131e54c3549d927b061b0b6e))
* **documents:** keep local editor session across Drive connection changes ([312b4ff](https://github.com/notmaddock/concept/commit/312b4ff8e06bb5ddbf51d9d237774bb444843f93))
* **documents:** keep local editor session across Drive connection changes ([1f8ab2b](https://github.com/notmaddock/concept/commit/1f8ab2b6306763e8e84212aaca21f02dcf5d0f18))
* **documents:** make local save retries write to disk ([d36e483](https://github.com/notmaddock/concept/commit/d36e48378796e84e9a11d643aa9e124608cfafe7))
* **documents:** make local save retries write to disk ([94f33d9](https://github.com/notmaddock/concept/commit/94f33d9e5133547d907678993ebeac0257a0b996))
* **documents:** make share-to-drive state reactive and reset on document switch ([27c6c24](https://github.com/notmaddock/concept/commit/27c6c242a70fb9ee03985f0fc8dd1bea51cb0f8f))
* **documents:** name the real consequence in the delete dialog ([1280c31](https://github.com/notmaddock/concept/commit/1280c3110207de12ff401041b6e0dd85a1d94f70))
* **documents:** name the real consequence in the delete dialog ([cf86b53](https://github.com/notmaddock/concept/commit/cf86b53f8fc2bd024c36cac688f90b425c3545ff))
* **documents:** persist asset bytes for webkit indexeddb ([4028a88](https://github.com/notmaddock/concept/commit/4028a88305fdd412e1cdace883cab7421f7645fe))
* **documents:** preview Drive files from metadata without seeding local state ([4e7a566](https://github.com/notmaddock/concept/commit/4e7a566b43b613b6221a6b6f61ab452ebe630753))
* **documents:** preview Drive files from metadata without seeding local state ([7865ffa](https://github.com/notmaddock/concept/commit/7865ffad5cbf24959f9d10b6a6d7df1e0db2160e))
* **documents:** recheck repository state after reading asset bytes ([fda96e5](https://github.com/notmaddock/concept/commit/fda96e52033a9fd5854a61b62139b38fd2e1ee85))
* **documents:** recover interrupted drive copies on refresh ([f5f4656](https://github.com/notmaddock/concept/commit/f5f465630f73102eae08ec97cb082a72ab547414))
* **documents:** recover interrupted drive copies on refresh ([387f86f](https://github.com/notmaddock/concept/commit/387f86ffca26047b0c3d2befb258619b554c2e1f))
* **documents:** reject invalid titles and restore rejected renames ([8caa3b8](https://github.com/notmaddock/concept/commit/8caa3b822d15c35186739005c8ec1befa62106ed))
* **documents:** reject invalid titles and restore rejected renames ([245ea1e](https://github.com/notmaddock/concept/commit/245ea1e3cff3121fa9ba91c445e5619a579b2676))
* **documents:** route local Share copy to Save to Google Drive ([3025f1e](https://github.com/notmaddock/concept/commit/3025f1ec6ed4488c86fa29ea66812f578d53719f))
* **documents:** route local Share copy to Save to Google Drive ([e445cae](https://github.com/notmaddock/concept/commit/e445cae3c40d8b0f3bfe05e74ed8a05a0859c6b6))
* **documents:** verify offline copies before drive disconnect ([773e4a4](https://github.com/notmaddock/concept/commit/773e4a488124ff77c8e864a05afb4289fad1e2f9))
* **documents:** verify offline copies before drive disconnect ([6bdf107](https://github.com/notmaddock/concept/commit/6bdf107ba67b4b1c6cb22da6d1ac241aac1ac43e))
* **drive:** address picker cancellation review findings ([e01c5f4](https://github.com/notmaddock/concept/commit/e01c5f410a720643e2c4f3b9b8ac51a169483dba))
* **drive:** keep recovery screen when the Drive picker is cancelled ([c8ae654](https://github.com/notmaddock/concept/commit/c8ae654a826ec176474ed44d8870d2c617e132e5))
* **drive:** keep recovery screen when the Drive picker is cancelled ([cc0cac4](https://github.com/notmaddock/concept/commit/cc0cac4d9e770c1e18f46d0ad732daad70d95021))
* **nova:** address PR review findings for image keyboard scoping ([dbe6e26](https://github.com/notmaddock/concept/commit/dbe6e2619bf9c9dffb260b91a6a71d65a755b878))
* **nova:** address review of cut fallback preserving image selection ([8848b14](https://github.com/notmaddock/concept/commit/8848b14bb4dbbb08324c5275fdf9447b01c4662b))
* **nova:** preserve image selection when cut cannot transfer embedded images ([2fa322b](https://github.com/notmaddock/concept/commit/2fa322bf5207c6159adc7d3f7d634a012d4a5580))
* **nova:** preserve image selection when cut cannot transfer embedded images ([745ab15](https://github.com/notmaddock/concept/commit/745ab15d235217e93536b592027a365764b69325))
* **nova:** scope image control stopPropagation to editor keys ([058392e](https://github.com/notmaddock/concept/commit/058392eb042a7f92f851c18c7671efd21d3a2712))
* **nova:** scope image keyboard handling and unnest interactive controls ([4cc115f](https://github.com/notmaddock/concept/commit/4cc115fdb237ddb6f485e903ac80c03c21080f1d))
* **nova:** scope image keyboard handling and unnest interactive controls ([8c4f32d](https://github.com/notmaddock/concept/commit/8c4f32d30fbcaf4c6be00923ce7f038ab277ebf7))
* **nova:** stop image control keys from inserting paragraphs ([73ac520](https://github.com/notmaddock/concept/commit/73ac520f4ea3a1439bc7ec703dd70686962de8f4))
* pin jsdom to 31.2.0 until Vitest ships jsdom 31.3 Blob fix ([9f7eb3c](https://github.com/notmaddock/concept/commit/9f7eb3c6d1287043954271bbbd5345ba559e1a50))


### Performance Improvements

* **documents:** batch Drive library refresh writes and notifications ([0a005be](https://github.com/notmaddock/concept/commit/0a005be823cff230a93c773109eea623e0a0b601))
* **documents:** batch Drive library refresh writes and notifications ([f71e987](https://github.com/notmaddock/concept/commit/f71e9875aa2ae1aa5cc58c9c6d463069a94d2dc4))
* **documents:** defer local revision metadata until the save status popover opens ([838b6ce](https://github.com/notmaddock/concept/commit/838b6ce15a75bc023439d0cda7e6428a292d1553))
* **documents:** defer local revision metadata until the save status popover opens ([878d4b7](https://github.com/notmaddock/concept/commit/878d4b7d4c78ff00994a26ec14bd4697307fdc76))
* **documents:** harden batched Drive refresh against review findings ([340c321](https://github.com/notmaddock/concept/commit/340c3214f81c3cd52c050dadcde714dd4844b633))
* **documents:** harden deferred revision metadata against stale display and lifecycle races ([4fa1f83](https://github.com/notmaddock/concept/commit/4fa1f8359a81d6c1b32c2ce15e93958a6b18282f))
* **documents:** reset popover-driven revision metadata requests when the document closes ([fc5ad9b](https://github.com/notmaddock/concept/commit/fc5ad9b389e82da20683f5867d621ce6c2cee915))
* **nova:** assign heading DOM ids per element from the shared outline read ([5a2e8d7](https://github.com/notmaddock/concept/commit/5a2e8d715708a6e6dd963493b823716ad2718e24))
* **nova:** share one outline read per committed editor state ([463641e](https://github.com/notmaddock/concept/commit/463641e0fd13ac76aead989633f8fd01eb44562e))
* **nova:** share one outline read per committed editor state ([e16c0dc](https://github.com/notmaddock/concept/commit/e16c0dc809c058b41e87d9b06f2b412c6a68292c))

## [0.4.0](https://github.com/notmaddock/concept/compare/v0.3.0...v0.4.0) (2026-12-12)


### Features

* **documents:** create an editable signal station notebook from help ([f1968aa](https://github.com/notmaddock/concept/commit/f1968aac5fd4a5d3762e698a2149f444e209faaa))
* **editor:** add a desktop table size picker ([12e13f6](https://github.com/notmaddock/concept/commit/12e13f617a21ea78cdcedad8c44a7a9c14beff5d))
* **editor:** add contents styles and shareable heading links ([566ab8a](https://github.com/notmaddock/concept/commit/566ab8a79451b6ea0a22f81f24b9194bc5b6f682))
* **editor:** add document authoring parity features ([7af0813](https://github.com/notmaddock/concept/commit/7af08132ab8e935cc6cf7df5baee5948814cdd8e))
* **editor:** add document find and replace ([b3e541e](https://github.com/notmaddock/concept/commit/b3e541e1e34332b9178b5a3ecf6e37b1e25f9098))
* **editor:** add document outline and live contents blocks ([ab696df](https://github.com/notmaddock/concept/commit/ab696df39fa2c175f10b240f884a8403c381632d))
* **editor:** add editable callouts with markdown and html support ([1e70784](https://github.com/notmaddock/concept/commit/1e707843d8d02e007e736d6d21622f6acd12138a))
* **editor:** add editable column sections ([0336845](https://github.com/notmaddock/concept/commit/0336845a62fd4b5406d472ece61bd31aaa7cbf1a))
* **editor:** add editable pen and shape sketches with local undo and png export ([af702c4](https://github.com/notmaddock/concept/commit/af702c49b4cb1cc5deeaee97846d3fe3901c5a9a))
* **editor:** add inline labels, collapsible notes and flashcard study sessions ([167a4c8](https://github.com/notmaddock/concept/commit/167a4c8f8ab41a5fd6fc1981ccdd9832cb95c72f))
* **editor:** add interactive function plots and calculation sheets ([6f6ed01](https://github.com/notmaddock/concept/commit/6f6ed01b7b230247e80d2e438985f240ab73535e))
* **editor:** add interactive notes, plots, sketches and study cards ([8ce57b7](https://github.com/notmaddock/concept/commit/8ce57b7216c5e38d6c5341134a9d1d11256a3b77))
* **editor:** add live word and character counts ([abdf5bf](https://github.com/notmaddock/concept/commit/abdf5bffb03e654c2c7f13edd288a94a0bfda366))
* **editor:** add native editable tables ([8211895](https://github.com/notmaddock/concept/commit/8211895b2b941619301ccd7a2c03f94e765d54c9))
* **editor:** let progress labels follow document checklists ([4636991](https://github.com/notmaddock/concept/commit/4636991f954643eaac793e0ab67ef339c3944f60))
* **editor:** play a short local audio preview of plotted functions ([e7eb363](https://github.com/notmaddock/concept/commit/e7eb36371ce38fc09d4bb13ff4d70206c4470374))
* **editor:** rebuild the selection formatting toolbar ([35b239d](https://github.com/notmaddock/concept/commit/35b239d4cc8088ee760a0cdd2d9ad91660cffc9d))
* **editor:** render latex equations and mermaid diagrams offline ([5201741](https://github.com/notmaddock/concept/commit/520174115e349c1e450c932390c8dbce956b7c1a))
* **editor:** zoom and download figures and refine narrow layouts ([807c106](https://github.com/notmaddock/concept/commit/807c1065c3ec29f71aabb254d7e5445f02307c67))


### Bug Fixes

* audit-driven bug fixes and performance improvements ([adb4f02](https://github.com/notmaddock/concept/commit/adb4f02c923161e78dc74094b0aa233cfa5795c9))
* **auth:** keep one account row per provider account ([4d8af37](https://github.com/notmaddock/concept/commit/4d8af379de62bc17280b8c9f81be0fbeec43416f))
* **clipboard:** handle a missing sanitized html fragment ([e946ba2](https://github.com/notmaddock/concept/commit/e946ba2439c5d703571744e9baf9fcb5505cb8fc))
* **clipboard:** handle a missing sanitized html fragment ([9f0650d](https://github.com/notmaddock/concept/commit/9f0650d69a4e97e3330f8d794b081930f267882b))
* **documents:** count image nodes for the export notice ([2fb15e9](https://github.com/notmaddock/concept/commit/2fb15e91fd68798b34e68918ac8262a17ff6cc39))
* **documents:** deliver publication hints suppressed by the rate limit ([3da24bb](https://github.com/notmaddock/concept/commit/3da24bb1cd691d014d2a5d3ff19f7b7f0aedc71e))
* **documents:** keep host:port links through the policy normalizer ([1ad854d](https://github.com/notmaddock/concept/commit/1ad854d5bfb5a463302347f5f2bc7ff793098001))
* **documents:** keep the canary warning open when its write fails ([4e17c1b](https://github.com/notmaddock/concept/commit/4e17c1b51f6a0d3e0f77ecbf2999bf972f71e6bb))
* **documents:** reject foreign-scheme urls instead of mangling them ([160ce2d](https://github.com/notmaddock/concept/commit/160ce2d4d97bab5f43ded565da2775c0f2d4dd13))
* **documents:** reopen lookups torn down mid-fetch ([827b3de](https://github.com/notmaddock/concept/commit/827b3de43364a8f2d99a842ed5736131a6d41605))
* **documents:** report recovered drive saves accurately ([f647e38](https://github.com/notmaddock/concept/commit/f647e38f47f872ababb7baef8c9630ffacf7b39f))
* **drive:** single-flight token refreshes and drop the sticky profile cache ([32a6b10](https://github.com/notmaddock/concept/commit/32a6b10c324a85dd9925bda5379ec0769af37127))
* **editor:** handle page breaks and word count in tables ([723a5c0](https://github.com/notmaddock/concept/commit/723a5c0b33fa100d7135d61ab51642c149f3a6df))
* **editor:** initialize heading IDs before editor mount ([1d26616](https://github.com/notmaddock/concept/commit/1d266166e31c6d67818a3aead696f8304b7c60b2))
* **editor:** isolate structured edits in undo history ([11e17db](https://github.com/notmaddock/concept/commit/11e17db4065044c98ad627fc27050d05037fe17b))
* **editor:** keep menu labels on one line ([49070ac](https://github.com/notmaddock/concept/commit/49070ac0fe972baebfd26cbe5a90039dfead163f))
* **editor:** keep the local save indicator steady ([4a37345](https://github.com/notmaddock/concept/commit/4a37345e5e1ab481bc8152cfe20aec87375f6fc6))
* **editor:** preserve heading anchors through blank edits ([c884322](https://github.com/notmaddock/concept/commit/c884322aadd038708510b09eaf7ab2659c0634d2))
* **editor:** preserve selections when inserting labels and validate conversions ([9f54bfa](https://github.com/notmaddock/concept/commit/9f54bfa8f3bd719ab2ccad98173fdfbbb95fe143))
* **editor:** preserve shared links when changing heading levels ([301d9e1](https://github.com/notmaddock/concept/commit/301d9e144c9fedf0025762a2ad1520bb2088bc41))
* **editor:** preserve table dialog focus from the insert menu ([bc3dae2](https://github.com/notmaddock/concept/commit/bc3dae2c1695dbde8da523b7a236a781b1deea13))
* **editor:** restore focus after navigation and menu actions ([c7eab3d](https://github.com/notmaddock/concept/commit/c7eab3d533147f884edc940a9a2da3fa1fcf0a4b))
* **editor:** restore generated figures without ingesting preview images ([60f7ace](https://github.com/notmaddock/concept/commit/60f7ace2b311def7d1ace7e65d3817d81a74ee4d))
* **editor:** reveal find matches and keep keyboard focus ([d3a3981](https://github.com/notmaddock/concept/commit/d3a3981c8e88d6468263f5069f32d9980868c92f))
* **editor:** transfer focus to the document outline ([b7e4198](https://github.com/notmaddock/concept/commit/b7e41986848ab29854fffa223a638968e8c181d2))
* **editor:** validate saved formatting selections ([9442247](https://github.com/notmaddock/concept/commit/9442247a3d6813c67c7b9971b9afc13ddf8ee898))
* **export:** preserve markdown table cells and escaped pipes ([478307f](https://github.com/notmaddock/concept/commit/478307f639b4034a6adb3a694fbf8c240fa6e0f3))
* **export:** track markdown conversion notices ([68f304f](https://github.com/notmaddock/concept/commit/68f304f06b300d3ae0fa02e2915032ff5ba714ec))
* **export:** verify rich content across document formats ([6b80477](https://github.com/notmaddock/concept/commit/6b80477e088d9136961c7dc0d261a3230fdd46d4))
* **nova:** check editability before ingesting image files ([d9e383a](https://github.com/notmaddock/concept/commit/d9e383afd72f0b7be5e690711938641fdfa6483e))
* **nova:** clamp oversized image blocks to the page container ([66d3ce7](https://github.com/notmaddock/concept/commit/66d3ce762b68d23ce220ae8a372956555bb92b7c))
* **nova:** delete the selection when cut falls back to the clipboard event ([b636ccf](https://github.com/notmaddock/concept/commit/b636ccfeea73c6517946e3a19585a4724bbd43a7))
* **nova:** forget measured page heights when pages are removed ([4acd45b](https://github.com/notmaddock/concept/commit/4acd45b6014fa01da21191285b7f1ed72f07d7d6))
* **nova:** keep plain clipboard fallback when async clipboard is unavailable ([6fa0691](https://github.com/notmaddock/concept/commit/6fa06914ce3f032bb8d32f08e079c9808c904826))
* **nova:** keep the color swatch fresh on style-only changes ([b76fa89](https://github.com/notmaddock/concept/commit/b76fa89268aa393155e01c64bc9f5d5bf5cdebde))
* **nova:** select the whole block on rapid multi-click ([1a19ecf](https://github.com/notmaddock/concept/commit/1a19ecf4ce8be0f8c53f862e2fedacedbcc8140d))
* **print:** keep page margins and table headers light with dark themes ([4701a2b](https://github.com/notmaddock/concept/commit/4701a2bc5a309e009147d7d9720eadbf33d63115))
* **realtime:** guard room sends and persist capability changes only ([4c32475](https://github.com/notmaddock/concept/commit/4c32475ec8821841d435603581875b03e44dcfc0))
* **realtime:** require same-origin websocket upgrades ([a9457a0](https://github.com/notmaddock/concept/commit/a9457a07a3aa075baa452699d520751c4af027b1))
* **realtime:** reset the ticket retry budget on explicit connect ([c747867](https://github.com/notmaddock/concept/commit/c747867878cfe26d135a3db06f622fc6de8293d1))
* **realtime:** sync reattached docs and stop endless ticket retries ([e29d572](https://github.com/notmaddock/concept/commit/e29d572913254bd15014405bfab9f74325dc20b7))


### Performance Improvements

* **documents:** bound editor connect polling and undo state churn ([cbe1c1f](https://github.com/notmaddock/concept/commit/cbe1c1f1f4fab21a2893d4693cabda4cee4c7013))
* **documents:** check missing assets after typing settles ([0804c6a](https://github.com/notmaddock/concept/commit/0804c6a5a43c2b02a6bbce99b65172987f06d77d))
* **documents:** debounce document details recompute ([076ad93](https://github.com/notmaddock/concept/commit/076ad939e1c3b775db8f8df14faa3a42ac7d51d2))
* **documents:** estimate package size instead of hashing previews ([a7d4667](https://github.com/notmaddock/concept/commit/a7d46671f920a38daa74dc626532ea15829b2117))
* **editor:** defer the editor bundle until a document opens ([7e9dd2e](https://github.com/notmaddock/concept/commit/7e9dd2ee1cb7d50b7bea245036adb9a69dc5227b))
* **nova:** bound per-update plugin work ([2d180fd](https://github.com/notmaddock/concept/commit/2d180fd66b0629ea846ad25689905cfd84c8bb93))
* **nova:** settle floating link editor updates without listener churn ([4822145](https://github.com/notmaddock/concept/commit/48221453cab591f5bcb35c12e568c255f170b64d))

## [0.3.0](https://github.com/notmaddock/concept/compare/v0.2.0...v0.3.0) (2026-11-17)


### Features

* **editor:** add shared shortcuts and help reference ([a437949](https://github.com/notmaddock/concept/commit/a4379492056fd08a23225762a9dafc0f6dfaeb3c))
* **editor:** fix slash navigation and add keyboard shortcuts ([#30](https://github.com/notmaddock/concept/issues/30)) ([9102df8](https://github.com/notmaddock/concept/commit/9102df8f6cbcf7b6f1056e63d354a0c2a087f731))
* **editor:** warn about paper layout export differences ([b1c35dd](https://github.com/notmaddock/concept/commit/b1c35dd9feb0c5c3b665659a6ffae15d9a7c2121))
* **nova:** add code blocks with prism highlighting ([#28](https://github.com/notmaddock/concept/issues/28)) ([8521117](https://github.com/notmaddock/concept/commit/85211172d139ee3daa6715cbf65f53ba156005a6))


### Bug Fixes

* **editor:** make slash menu navigation sequential ([3b00f43](https://github.com/notmaddock/concept/commit/3b00f438bd2f6b4147d7ad970ed2c1ab5f932f07))
* **editor:** match slash menu rounding to menu bar ([7cea3a4](https://github.com/notmaddock/concept/commit/7cea3a4a8a5db276be1e191c5adfc79b2568d63a))
* **nova:** match code block radius to inset controls ([8bdf339](https://github.com/notmaddock/concept/commit/8bdf33957c21c85fe277393f7ed94c7d35379a4c))
* **nova:** reduce code action toolbar inset ([44ae81c](https://github.com/notmaddock/concept/commit/44ae81c5cc1b2506b49099ba759d305f599fd45b))
* **nova:** restore natural code action control rounding ([26e06f2](https://github.com/notmaddock/concept/commit/26e06f2bdf7d90da7cee8d49c152eb9b8a2798be))
* organize deployments and refine code block controls ([4ea5454](https://github.com/notmaddock/concept/commit/4ea545401987050996bfcce2520461843d3d6634))

## [0.2.0](https://github.com/notmaddock/concept/compare/v0.1.0...v0.2.0) (2026-11-12)


### Features

* **ci:** budget the whole initial bundle graph ([6085fc2](https://github.com/notmaddock/concept/commit/6085fc2a016f2cf0a7d4def5ef8bec2bd27a9bac))
* **documents:** preserve exportable html classes ([5976948](https://github.com/notmaddock/concept/commit/5976948ef792f956773bf5f65721e7e60c7eefd8))
* **documents:** surface markdown import warnings ([af0be6d](https://github.com/notmaddock/concept/commit/af0be6d20218a96b7cb94dc4953ab9327125ba7a))
* **editor:** add link node and autolink ([1b81199](https://github.com/notmaddock/concept/commit/1b81199e9e25ee0e449560723cd11fe6d211ad84))
* **editor:** complete phase 0 editor foundations ([77f179c](https://github.com/notmaddock/concept/commit/77f179c74661e168f0c9e673fdfdcf547b349513))
* **editor:** register code node ([7e636d2](https://github.com/notmaddock/concept/commit/7e636d2abe826fb52374664012a6fff5a1d66be0))
* **worker:** add csp and iframe policy ([6d2eb28](https://github.com/notmaddock/concept/commit/6d2eb28992f062ac7ff96e6b02de4ec8b0cbaca3))


### Bug Fixes

* **documents:** accept spaced tel links ([0f30b64](https://github.com/notmaddock/concept/commit/0f30b6418eda14f90cb8b7866b317db1af27019a))
* **documents:** apply link policy to html export ([090fd56](https://github.com/notmaddock/concept/commit/090fd56339a7f32fb0fe63ca585ed054662c9ee3))
* **documents:** name import warnings in the toast ([b9d235a](https://github.com/notmaddock/concept/commit/b9d235a6317f4bdc714c39d7e761900fad330b43))
* **documents:** treat page nodes as reference-free ([7826aaf](https://github.com/notmaddock/concept/commit/7826aafea18b8eaeff8a6542ae2d69dbc828c6cb))
* **editor:** close the link preview after removing an autolink ([478664c](https://github.com/notmaddock/concept/commit/478664cb6762d48c03cb32bdc391b24b7aa788f6))
* **editor:** compute link state for the floating toolbar ([4bda01e](https://github.com/notmaddock/concept/commit/4bda01efb4fca4fea1221ef3f0ebfa07fb8ebf5c))
* **editor:** describe the link dialog for assistive tech ([3f8617e](https://github.com/notmaddock/concept/commit/3f8617e4e0c55cd985403b51cebc3db32ec41e71))
* **editor:** open the link dialog without a stored selection ([08023ff](https://github.com/notmaddock/concept/commit/08023ffad13779c6f0ed20570801ee542fa6e461))
* **editor:** stabilize link editing and autolink policy ([8e895a2](https://github.com/notmaddock/concept/commit/8e895a2ac1c419f2e926634ec836886e8fc6cbf2))
* **editor:** stabilize link editing, normalize export links, and preserve token classes ([f64c679](https://github.com/notmaddock/concept/commit/f64c6795fbf152ba347d38f52b56807274ce6152))
* **worker:** allow drive picker origins in csp ([2474520](https://github.com/notmaddock/concept/commit/247452033e5a18eb8a9d52bff3c1050c8aafb557))
* **worker:** share embed hosts and narrow connect-src ([a70cda0](https://github.com/notmaddock/concept/commit/a70cda09a74e4a17728ae56bc2cdae2c7f0b7ce7))

## [0.1.0](https://github.com/notmaddock/concept/releases/tag/v0.1.0) (2026-11-10)

### Highlights

* First tagged release: local and Google Drive documents, realtime collaboration, image embedding, document themes, import/export, and paged documents.

### Features

* **editor:** add automatic pagination, manual page breaks, and page setup
* **changelog:** add in-app release notes with a "What's new?" prompt and a Help menu entry
* **release:** add release-please versioning, generated changelogs, and release-gated production deploys

### Bug Fixes

* **editor:** keep page content height natural and reflow pages after fonts load
* **editor:** polish paged layout edge cases
