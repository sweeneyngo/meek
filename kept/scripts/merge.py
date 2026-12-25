#!/usr/bin/env python3
"""merge.py LABEL=RUN[,RUN] ...: writes view/copies/LABEL.tsv from the logs of these runs, later runs first to last. LABEL may be NEW:OLD, to take label OLD of the logs."""
import glob,os,sys
LAB='/tmp/claude-0/s/214367130151/scratchpad/agents/cleaner-original'
os.makedirs(f'{LAB}/view/copies',exist_ok=True)
for a in sys.argv[1:]:
    names,runs=a.split('='); name,_,was=names.partition(':'); was=was or name
    rows={}
    for run in runs.split(','):
        for p in sorted(glob.glob(f'{LAB}/store/logs/{run}/*.txt')):
            for line in open(p,errors='replace'):
                line=line.rstrip('\n'); line=line[29:] if len(line)>29 and line[10:11]=='T' else line
                if line.startswith('ROW\tcopies\t'+was+'\t'):
                    rest=line.split('\t',3)[3]; rows[rest.split('\t')[0]]=rest
    open(f'{LAB}/view/copies/{name}.tsv','w').write('\n'.join(rows[k] for k in sorted(rows))+'\n')
    print(name,len(rows))
