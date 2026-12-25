import os,resource,subprocess,sys,time
words,command=sys.argv[1],sys.argv[2:]
t=time.time(); subprocess.run(command,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True); t=time.time()-t
u=resource.getrusage(resource.RUSAGE_CHILDREN)
print(words.replace('%e',f'{t:.2f}').replace('%U',f'{u.ru_utime:.1f}').replace('%M',str(u.ru_maxrss)))
