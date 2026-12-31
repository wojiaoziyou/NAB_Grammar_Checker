# NAB: No-AI-Bullshit Grammar Checker

I'm a writer. I'm so extremely tired of all those "AI-powered"/"AI-enhanced" grammar checkers all over the place nowadays. English is not my native language, so I really seriously do need at least one basic round of grammar check before sending the writings out, like in the good old school days when auto-correction actually really only corrects the typos, as it should. I just want the old-age traditional grammar checkers that use only textbook-level rulesets, before this whole gen-AI bullshit starts invading the world like locusts passing through the field, eating up the harvest of creative minds, forcing the good old writers to retreat to the corner of the world, searching in vain for something that remains clean and pure and uncontaminated by the gen-AI.

Sadly I just can't find any tool online nowadays I can trust or use without wondering if they *really* didn't use any AI in the background even though they may *claim* they haven't used AI. Like, you can just *see* the exact webpage on their website claiming no-AI is clearly written by AI. You'd just wonder, if they write those webpage ad lines with AI, what else might they include AI with? Or the ones that claim to be no-AI but they also have several different tiers: free plan is correcting only, paid plan has something about rephrasing, and you'd just know, there's no way they don't have some LLM in the background to do the rephrasing, but then if they have AI for that, what else they might use AI for? Is their free plan really as AI-free as they claim it to be?

The fortunate thing out of all those misfortunes: I just remembered I also happen to be an engineer. I can create a grammar checker for myself, locally, offline, and know with confidence that it would definitely not include any LLM bullshit in it.

That's what I'm gonna create.

<br>

![The inside of Bobby's panic room with a huge pentagon on the floor, from Supernatural S04E02](/docs/402-1.jpg)

![Bobby saying "Completely coated in salt. One hundred percent ghost-proof."](/docs/402-2.jpg)

![Sam says, amused (out of frame), "You built a panic room?"](/docs/402-3.jpg)

![Bobby says with a raised eyebrow, "I had a weekend off."](/docs/402-4.jpg)

![Dean grins at Bobby and says, "You're awesome."](/docs/402-5.jpg)

And yep, I did just the same. I built a ~~ghost-proof, demon-proof~~ AI-proof panic room. Well, "I had a weekend off."

(Can I hear someone telling me "You're awesome" now?)

Welcome to the ~~ghost~~ AI apocalypse.

<br>

(PS: I recognize that the coding of this tool involves AI (it's Opus 5.6 specifically), but I consider since it's only used as an efficiency tool instead of a creation tool, therefore it does not violate my own no-AI (for writing/editing/any creative work) rule. And the hardcoded built-in rulesets and the code are manually reviewed. The ready-to-use grammar checker tool at the end of the day does not include or utilize any LLM when checking the input texts.)

------

Ok, seriously, you might be looking for some of these actual useful information instead of my venting:

# How to use it

Go to [Release](https://github.com/wojiaoziyou/NAB_Grammar_Checker/releases) and download the script called "nab-grammar-checker.html". Double-click it on your computer and open it in the browser, and there you go, do your grammar checking in there, everything should be self-explanary. (Oh, and by the way, disable "Grammarly" if you have it, will ya?)

I won't know what you put in there, and that html file doesn't know what you put in there. Everything is just in that opened page. Do it offline if you like (or still don't believe that it doesn't use any AI). Nothing is saved anywhere, so if you close the page, everything is lost, so copy-paste everything back to whatever writing tool you're using to actually write things.

Everything this grammar checker uses (all the grammar rules, all the dictionaries) are all inside that single html file; you can check it yourself if you want, see what all those grammar rules are that this tool uses. It's just an old-school thing that checks the text against those rules one by one, as it should, as I want it to.

It's utterly and completely AI-less, serverless, cloudless, and runs totally locally without installation. So if it's not the no-AI feature that you're looking for, if you want privacy, that's *it* for you, too.

*One file to rule them all.*

# Disclaimer

It's initially only developed to be used by myself. So I don't really care about multi-platform support or whatever other additional features. It *should* work for any system (since it's just an html file), but I don't know for sure since I only used it on windows.

And it only opens Markdown file, because that's what I use for writing. I don't know if it's going to work for Word or any other file formats (presumably no), and I don't really intend to add them (because I give up writing on Word long ago). You should still be able to use copy-paste to get your text checked. (PS: Writing in Markdown is just like writing directly in txt file, except that it can do a little bit more formatting like **bold**, *italic*, ~~strikethrough~~ really really easily. And there is no idiotic AI telling you "what's the most likely word you're going to type after this" that's usually wrong and extremely annoying. If anyone is interested in knowing more about it, I use [Typora](https://typora.io/) as my Markdown editor, which is just super clean and simple ([Obsidian](https://obsidian.md/) is fine too, but I don't like it as much).)

Also because I mostly develop this for myself, some custom rules and vocabulary are particularly tailored for my own writing, many of which is fanfic writing. Which is to say, I manually added quite many common fandom terms as accepted known vocabulary so that they'd never be flagged as wrong since I use them so much. (Just in case you're wondering why something you're writing might be typo for a real word but not flagged by the tool, it might be because I added it as a known fandom word.) Which also means if you happen to be in the same fandom as I am, that's gonna be a huge bless. (What fandom that is, you might ask? Come on, you can't tell just from the screenshots I added above and my writing style here? It's deliberate, and it really should be enough of a hint already.)

Some of my friends are also interested in using it, that's why I'm putting it out there for whoever wants to use it too. For clarification, this is not and will never be for commercial use. Life is hard enough, we as writers really deserve something that's simple and nice and free and working. It will always be free for everyone who would like some clean old-school no-LLM no-bullshit grammar checker.

# Q&A

**Q:** This thing is not smart enough; it can't find all the mistakes in my writing.

**A:** No shit it's not smart, you idjit, nowadays only the gen-AI is "smart", innit? You're here for a reason, otherwise feel free to just go out there using those "AI-powered" grammar checkers everywhere. But if you're still here, know that no-AI means all this grammar checker tool does is just checking the text against a few thousand grammar rules one by one, so if something is not in the rulebook, then it's not gonna mark it. If you want it to be marked, I'll need to add that rule.

(I will keep adding more rules if I find some in my own writing, but it's never gonna be as "smart" as gen-AI, because, proudly, it ain't that and will never be.)
