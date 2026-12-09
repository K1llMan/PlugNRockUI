import type { LoadedSong, SearchMeta } from "../../types";

import { EntryProcessorManager } from "./EntryProcessorManager";
import { FeedpakArrangement } from "./cdlcFormats/FeedpakArrangement";
import { GuitarProArrangement } from "./cdlcFormats/GuitarProArrangement";
//import { JsonArrangement } from "./cdlcFormats/JsonArrangement";
import { JsonFolderArrangement } from "./cdlcFormats/JsonFolderArrangement";
import { PsarcArrangement } from "./cdlcFormats/PsarcArrangement";
//import { XmlArrangement } from "./cdlcFormats/XmlArrangement";
import { XmlFolderArrangement } from "./cdlcFormats/XmlFolderArrangement";

const formatsProcessor = new EntryProcessorManager<LoadedSong, SearchMeta>([
    new PsarcArrangement(),
    new FeedpakArrangement(),
    new GuitarProArrangement(),
    new XmlFolderArrangement(),
    //new XmlArrangement(),
    new JsonFolderArrangement(),
    //new JsonArrangement()
])

export { formatsProcessor as CDLCProcessor };